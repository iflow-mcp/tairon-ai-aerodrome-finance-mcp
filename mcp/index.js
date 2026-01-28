#!/usr/bin/env node
const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");
const { z } = require("zod");
const ethers = require("ethers");
const axios = require("axios");

// Define minimal ERC20 ABI
const ERC20ABI = [
  "function balanceOf(address account) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function symbol() external view returns (string)",
  "function decimals() external view returns (uint8)",
  "function name() external view returns (string)",
  "function totalSupply() external view returns (uint256)"
];

// Aerodrome Router ABI (simplified)
const AERODROME_ROUTER_ABI = [
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable)[] routes, address to, uint256 deadline) external returns (uint256[] amounts)",
  "function swapExactETHForTokens(uint256 amountOutMin, (address from, address to, bool stable)[] routes, address to, uint256 deadline) external payable returns (uint256[] amounts)",
  "function swapExactTokensForETH(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable)[] routes, address to, uint256 deadline) external returns (uint256[] amounts)",
  "function getAmountsOut(uint256 amountIn, (address from, address to, bool stable)[] routes) external view returns (uint256[] amounts)",
  "function addLiquidity(address tokenA, address tokenB, bool stable, uint256 amountADesired, uint256 amountBDesired, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) external returns (uint256 amountA, uint256 amountB, uint256 liquidity)",
  "function removeLiquidity(address tokenA, address tokenB, bool stable, uint256 liquidity, uint256 amountAMin, uint256 amountBMin, address to, uint256 deadline) external returns (uint256 amountA, uint256 amountB)"
];

// Pool Factory ABI
const POOL_FACTORY_ABI = [
  "function allPoolsLength() external view returns (uint256)",
  "function allPools(uint256 index) external view returns (address)",
  "function getPool(address tokenA, address tokenB, bool stable) external view returns (address)",
  "function isPair(address pool) external view returns (bool)"
];

// Pool ABI
const POOL_ABI = [
  "function token0() external view returns (address)",
  "function token1() external view returns (address)",
  "function stable() external view returns (bool)",
  "function getReserves() external view returns (uint256 reserve0, uint256 reserve1, uint256 blockTimestampLast)",
  "function totalSupply() external view returns (uint256)",
  "function symbol() external view returns (string)",
  "function decimals() external view returns (uint8)",
  "function getAmountOut(uint256 amountIn, address tokenIn) external view returns (uint256)"
];

// WETH ABI for deposit and withdraw
const WETH_ABI = [
  "function deposit() external payable",
  "function withdraw(uint256 wad) external",
  "function balanceOf(address account) external view returns (uint256)"
];

// Load environment variables
require('dotenv').config();
const { parseUnits, formatUnits } = ethers.utils;

// Aerodrome Finance configuration on Base chain
const AERODROME_CONFIG = {
  chainId: 8453, // Base chain
  rpcUrl: process.env.BASE_RPC_URL || "https://base-rpc.publicnode.com",
  router: "0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43", // Aerodrome Router
  factory: "0x420DD381b31aEf6683db6B902084cB0FFECe40Da", // Aerodrome Factory (checksummed)
  voter: "0x16613524e02ad97eDfeF371bC883F2F5d6C480A5", // Voter contract
  weth: "0x4200000000000000000000000000000000000006", // WETH on Base
  aero: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", // AERO token
  name: "Base"
};

const WALLET_PRIVATE_KEY = process.env.WALLET_PRIVATE_KEY;

// Initialize MCP server
const server = new McpServer({
  name: "Aerodrome Finance MCP",
  version: "0.1.0",
  description: "An MCP server for AI agents to interact with Aerodrome Finance DEX on Base chain"
});

// Get provider
function getProvider() {
  return new ethers.providers.JsonRpcProvider(AERODROME_CONFIG.rpcUrl);
}

// Create wallet instance
function getWallet() {
  if (!WALLET_PRIVATE_KEY) {
    throw new Error("WALLET_PRIVATE_KEY environment variable is required for swap execution");
  }
  const provider = getProvider();
  return new ethers.Wallet(WALLET_PRIVATE_KEY, provider);
}

// Helper function to get token info
async function getTokenInfo(tokenAddress, provider) {
  try {
    const tokenContract = new ethers.Contract(tokenAddress, ERC20ABI, provider);
    const [symbol, decimals, name] = await Promise.all([
      tokenContract.symbol(),
      tokenContract.decimals(),
      tokenContract.name()
    ]);
    return { address: tokenAddress, symbol, decimals, name };
  } catch (error) {
    return { address: tokenAddress, symbol: "UNKNOWN", decimals: 18, name: "Unknown Token" };
  }
}

// Check wallet balance
async function checkBalance(wallet, tokenAddress, isNative = false) {
  const provider = wallet.provider;
  if (isNative) {
    const balance = await provider.getBalance(wallet.address);
    if (balance.isZero()) {
      throw new Error(`Zero ETH balance. Please deposit funds to ${wallet.address}.`);
    }
    return balance;
  } else {
    const tokenContract = new ethers.Contract(tokenAddress, ERC20ABI, provider);
    const balance = await tokenContract.balanceOf(wallet.address);
    if (balance.isZero()) {
      const symbol = await tokenContract.symbol();
      throw new Error(`Zero ${symbol} balance. Please deposit funds to ${wallet.address}.`);
    }
    return balance;
  }
}

// Tool: Get token information
server.tool(
  "getTokenInfo",
  "Get information about a token on Base chain",
  {
    tokenAddress: z.string().describe("Token contract address")
  },
  async ({ tokenAddress }) => {
    try {
      const provider = getProvider();
      const info = await getTokenInfo(tokenAddress, provider);

      const tokenContract = new ethers.Contract(tokenAddress, ERC20ABI, provider);
      const totalSupply = await tokenContract.totalSupply();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            ...info,
            totalSupply: formatUnits(totalSupply, info.decimals),
            chainId: AERODROME_CONFIG.chainId,
            chain: AERODROME_CONFIG.name
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get token info: ${error.message}`);
    }
  }
);

// Tool: Get pool information
server.tool(
  "getPoolInfo",
  "Get information about a liquidity pool on Aerodrome",
  {
    tokenA: z.string().describe("First token address"),
    tokenB: z.string().describe("Second token address"),
    stable: z.boolean().default(false).describe("Whether this is a stable pool")
  },
  async ({ tokenA, tokenB, stable }) => {
    try {
      const provider = getProvider();
      const factory = new ethers.Contract(AERODROME_CONFIG.factory, POOL_FACTORY_ABI, provider);

      const poolAddress = await factory.getPool(tokenA, tokenB, stable);
      if (poolAddress === ethers.constants.AddressZero) {
        throw new Error("Pool does not exist");
      }

      const pool = new ethers.Contract(poolAddress, POOL_ABI, provider);
      const [reserves, totalSupply, token0, token1] = await Promise.all([
        pool.getReserves(),
        pool.totalSupply(),
        pool.token0(),
        pool.token1()
      ]);

      const [token0Info, token1Info] = await Promise.all([
        getTokenInfo(token0, provider),
        getTokenInfo(token1, provider)
      ]);

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            poolAddress,
            stable,
            token0: token0Info,
            token1: token1Info,
            reserves: {
              token0: formatUnits(reserves.reserve0, token0Info.decimals),
              token1: formatUnits(reserves.reserve1, token1Info.decimals)
            },
            totalSupply: formatUnits(totalSupply, 18),
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get pool info: ${error.message}`);
    }
  }
);

// Tool: Get all pools
server.tool(
  "getAllPools",
  "Get a list of all pools on Aerodrome (limited to first 100)",
  {
    limit: z.number().default(20).describe("Maximum number of pools to return")
  },
  async ({ limit }) => {
    try {
      const provider = getProvider();
      const factory = new ethers.Contract(AERODROME_CONFIG.factory, POOL_FACTORY_ABI, provider);

      const totalPools = await factory.allPoolsLength();
      const poolsToFetch = Math.min(limit, totalPools.toNumber());

      const pools = [];
      for (let i = totalPools.toNumber() - 1; i >= Math.max(0, totalPools.toNumber() - poolsToFetch); i--) {
        const poolAddress = await factory.allPools(i);
        const pool = new ethers.Contract(poolAddress, POOL_ABI, provider);

        try {
          const [token0, token1, stable, reserves] = await Promise.all([
            pool.token0(),
            pool.token1(),
            pool.stable(),
            pool.getReserves()
          ]);

          const [token0Info, token1Info] = await Promise.all([
            getTokenInfo(token0, provider),
            getTokenInfo(token1, provider)
          ]);

          pools.push({
            address: poolAddress,
            token0: token0Info.symbol,
            token1: token1Info.symbol,
            stable,
            reserves: {
              token0: formatUnits(reserves.reserve0, token0Info.decimals),
              token1: formatUnits(reserves.reserve1, token1Info.decimals)
            }
          });
        } catch (err) {
          // Skip pools that fail to load
        }
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            totalPools: totalPools.toNumber(),
            returned: pools.length,
            pools,
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get pools: ${error.message}`);
    }
  }
);

// Tool: Get price quote
server.tool(
  "getQuote",
  "Get a price quote for a swap on Aerodrome",
  {
    tokenIn: z.string().describe("Input token address ('NATIVE' for ETH)"),
    tokenOut: z.string().describe("Output token address ('NATIVE' for ETH)"),
    amountIn: z.string().describe("Amount of input token"),
    stable: z.boolean().default(false).describe("Whether to use stable pool")
  },
  async ({ tokenIn, tokenOut, amountIn, stable }) => {
    try {
      const provider = getProvider();
      const router = new ethers.Contract(AERODROME_CONFIG.router, AERODROME_ROUTER_ABI, provider);

      const isNativeIn = tokenIn.toLowerCase() === "native";
      const isNativeOut = tokenOut.toLowerCase() === "native";

      const actualTokenIn = isNativeIn ? AERODROME_CONFIG.weth : tokenIn;
      const actualTokenOut = isNativeOut ? AERODROME_CONFIG.weth : tokenOut;

      const tokenInInfo = await getTokenInfo(actualTokenIn, provider);
      const tokenOutInfo = await getTokenInfo(actualTokenOut, provider);

      const amountInWei = parseUnits(amountIn, tokenInInfo.decimals);

      const routes = [{
        from: actualTokenIn,
        to: actualTokenOut,
        stable: stable
      }];

      const amounts = await router.getAmountsOut(amountInWei, routes);
      const amountOut = amounts[amounts.length - 1];

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            tokenIn: {
              address: actualTokenIn,
              symbol: tokenInInfo.symbol,
              amount: amountIn
            },
            tokenOut: {
              address: actualTokenOut,
              symbol: tokenOutInfo.symbol,
              amount: formatUnits(amountOut, tokenOutInfo.decimals)
            },
            stable,
            price: (parseFloat(formatUnits(amountOut, tokenOutInfo.decimals)) / parseFloat(amountIn)).toFixed(6),
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get quote: ${error.message}`);
    }
  }
);

// Tool: Execute swap
server.tool(
  "executeSwap",
  "Execute a swap on Aerodrome",
  {
    tokenIn: z.string().describe("Input token address ('NATIVE' for ETH)"),
    tokenOut: z.string().describe("Output token address ('NATIVE' for ETH)"),
    amountIn: z.string().describe("Amount of input token"),
    minAmountOut: z.string().optional().describe("Minimum amount of output token"),
    stable: z.boolean().default(false).describe("Whether to use stable pool"),
    slippage: z.number().default(0.5).describe("Slippage tolerance in percentage"),
    deadline: z.number().default(20).describe("Transaction deadline in minutes")
  },
  async ({ tokenIn, tokenOut, amountIn, minAmountOut, stable, slippage, deadline }) => {
    try {
      const wallet = getWallet();
      const router = new ethers.Contract(AERODROME_CONFIG.router, AERODROME_ROUTER_ABI, wallet);

      const isNativeIn = tokenIn.toLowerCase() === "native";
      const isNativeOut = tokenOut.toLowerCase() === "native";

      const actualTokenIn = isNativeIn ? AERODROME_CONFIG.weth : tokenIn;
      const actualTokenOut = isNativeOut ? AERODROME_CONFIG.weth : tokenOut;

      const tokenInInfo = await getTokenInfo(actualTokenIn, wallet.provider);
      const tokenOutInfo = await getTokenInfo(actualTokenOut, wallet.provider);

      const amountInWei = parseUnits(amountIn, tokenInInfo.decimals);

      // Check balance
      await checkBalance(wallet, isNativeIn ? null : actualTokenIn, isNativeIn);

      // Calculate minimum output if not provided
      let amountOutMin;
      if (minAmountOut) {
        amountOutMin = parseUnits(minAmountOut, tokenOutInfo.decimals);
      } else {
        const routes = [{
          from: actualTokenIn,
          to: actualTokenOut,
          stable: stable
        }];
        const amounts = await router.getAmountsOut(amountInWei, routes);
        const expectedOut = amounts[amounts.length - 1];
        amountOutMin = expectedOut.mul(10000 - Math.floor(slippage * 100)).div(10000);
      }

      const routes = [{
        from: actualTokenIn,
        to: actualTokenOut,
        stable: stable
      }];

      const deadlineTimestamp = Math.floor(Date.now() / 1000) + (deadline * 60);

      let tx;

      if (isNativeIn) {
        // Swap ETH for tokens
        tx = await router.swapExactETHForTokens(
          amountOutMin,
          routes,
          wallet.address,
          deadlineTimestamp,
          { value: amountInWei }
        );
      } else if (isNativeOut) {
        // Approve and swap tokens for ETH
        const tokenContract = new ethers.Contract(actualTokenIn, ERC20ABI, wallet);
        const allowance = await tokenContract.allowance(wallet.address, AERODROME_CONFIG.router);
        if (allowance.lt(amountInWei)) {
          const approveTx = await tokenContract.approve(AERODROME_CONFIG.router, ethers.constants.MaxUint256);
          await approveTx.wait();
        }

        tx = await router.swapExactTokensForETH(
          amountInWei,
          amountOutMin,
          routes,
          wallet.address,
          deadlineTimestamp
        );
      } else {
        // Approve and swap tokens for tokens
        const tokenContract = new ethers.Contract(actualTokenIn, ERC20ABI, wallet);
        const allowance = await tokenContract.allowance(wallet.address, AERODROME_CONFIG.router);
        if (allowance.lt(amountInWei)) {
          const approveTx = await tokenContract.approve(AERODROME_CONFIG.router, ethers.constants.MaxUint256);
          await approveTx.wait();
        }

        tx = await router.swapExactTokensForTokens(
          amountInWei,
          amountOutMin,
          routes,
          wallet.address,
          deadlineTimestamp
        );
      }

      const receipt = await tx.wait();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            txHash: receipt.transactionHash,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed.toString(),
            tokenIn: {
              address: actualTokenIn,
              symbol: tokenInInfo.symbol,
              amount: amountIn
            },
            tokenOut: {
              address: actualTokenOut,
              symbol: tokenOutInfo.symbol,
              minAmount: formatUnits(amountOutMin, tokenOutInfo.decimals)
            },
            stable,
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Swap failed: ${error.message}`);
    }
  }
);

// Tool: Add liquidity
server.tool(
  "addLiquidity",
  "Add liquidity to an Aerodrome pool",
  {
    tokenA: z.string().describe("First token address"),
    tokenB: z.string().describe("Second token address"),
    amountA: z.string().describe("Amount of first token"),
    amountB: z.string().describe("Amount of second token"),
    stable: z.boolean().default(false).describe("Whether this is a stable pool"),
    slippage: z.number().default(0.5).describe("Slippage tolerance in percentage"),
    deadline: z.number().default(20).describe("Transaction deadline in minutes")
  },
  async ({ tokenA, tokenB, amountA, amountB, stable, slippage, deadline }) => {
    try {
      const wallet = getWallet();
      const router = new ethers.Contract(AERODROME_CONFIG.router, AERODROME_ROUTER_ABI, wallet);

      const tokenAInfo = await getTokenInfo(tokenA, wallet.provider);
      const tokenBInfo = await getTokenInfo(tokenB, wallet.provider);

      const amountAWei = parseUnits(amountA, tokenAInfo.decimals);
      const amountBWei = parseUnits(amountB, tokenBInfo.decimals);

      const amountAMin = amountAWei.mul(10000 - Math.floor(slippage * 100)).div(10000);
      const amountBMin = amountBWei.mul(10000 - Math.floor(slippage * 100)).div(10000);

      // Approve tokens
      const tokenAContract = new ethers.Contract(tokenA, ERC20ABI, wallet);
      const tokenBContract = new ethers.Contract(tokenB, ERC20ABI, wallet);

      const [allowanceA, allowanceB] = await Promise.all([
        tokenAContract.allowance(wallet.address, AERODROME_CONFIG.router),
        tokenBContract.allowance(wallet.address, AERODROME_CONFIG.router)
      ]);

      if (allowanceA.lt(amountAWei)) {
        const approveTx = await tokenAContract.approve(AERODROME_CONFIG.router, ethers.constants.MaxUint256);
        await approveTx.wait();
      }

      if (allowanceB.lt(amountBWei)) {
        const approveTx = await tokenBContract.approve(AERODROME_CONFIG.router, ethers.constants.MaxUint256);
        await approveTx.wait();
      }

      const deadlineTimestamp = Math.floor(Date.now() / 1000) + (deadline * 60);

      const tx = await router.addLiquidity(
        tokenA,
        tokenB,
        stable,
        amountAWei,
        amountBWei,
        amountAMin,
        amountBMin,
        wallet.address,
        deadlineTimestamp
      );

      const receipt = await tx.wait();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            success: true,
            txHash: receipt.transactionHash,
            blockNumber: receipt.blockNumber,
            gasUsed: receipt.gasUsed.toString(),
            tokenA: {
              address: tokenA,
              symbol: tokenAInfo.symbol,
              amount: amountA
            },
            tokenB: {
              address: tokenB,
              symbol: tokenBInfo.symbol,
              amount: amountB
            },
            stable,
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to add liquidity: ${error.message}`);
    }
  }
);

// Tool: Get wallet balances
server.tool(
  "getWalletBalances",
  "Get token balances for the configured wallet",
  {
    tokens: z.array(z.string()).describe("Array of token addresses to check (use 'NATIVE' for ETH)")
  },
  async ({ tokens }) => {
    try {
      const wallet = getWallet();
      const balances = [];

      for (const token of tokens) {
        if (token.toLowerCase() === "native") {
          const balance = await wallet.provider.getBalance(wallet.address);
          balances.push({
            token: "ETH",
            address: "NATIVE",
            balance: formatUnits(balance, 18),
            decimals: 18
          });
        } else {
          const tokenInfo = await getTokenInfo(token, wallet.provider);
          const tokenContract = new ethers.Contract(token, ERC20ABI, wallet.provider);
          const balance = await tokenContract.balanceOf(wallet.address);
          balances.push({
            token: tokenInfo.symbol,
            address: token,
            balance: formatUnits(balance, tokenInfo.decimals),
            decimals: tokenInfo.decimals
          });
        }
      }

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            wallet: wallet.address,
            balances,
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get balances: ${error.message}`);
    }
  }
);

// Tool: Get service info
server.tool(
  "getServiceInfo",
  "Get information about the Aerodrome Finance MCP service",
  {},
  async () => {
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          name: "Aerodrome Finance MCP",
          version: "1.0.0",
          description: "MCP server for interacting with Aerodrome Finance DEX on Base chain",
          chain: {
            name: AERODROME_CONFIG.name,
            id: AERODROME_CONFIG.chainId,
            rpc: AERODROME_CONFIG.rpcUrl
          },
          contracts: {
            router: AERODROME_CONFIG.router,
            factory: AERODROME_CONFIG.factory,
            voter: AERODROME_CONFIG.voter,
            weth: AERODROME_CONFIG.weth,
            aero: AERODROME_CONFIG.aero
          },
          capabilities: [
            "getServiceInfo",
            "getTokenInfo",
            "getPoolInfo",
            "getPoolByTokens",
            "getAllPools",
            "getQuote",
            "getQuoteSimple",
            "getQuoteRest",
            "executeSwap",
            "addLiquidity",
            "getWalletBalances"
          ],
          supportedTokens: {
            WETH: "0x4200000000000000000000000000000000000006",
            USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            DAI: "0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb",
            AERO: "0x940181a94A35A4569E4529A3CDfB74e38FD98631",
            cbETH: "0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22",
            USDbC: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA"
          }
        }, null, 2)
      }]
    };
  }
);

// Tool: Get pool by token pair (simplified API)
server.tool(
  "getPoolByTokens",
  "Get pool information by token pair addresses",
  {
    tokenA: z.string().describe("First token address"),
    tokenB: z.string().describe("Second token address"),
    stable: z.boolean().default(false).describe("Whether to look for stable pool")
  },
  async ({ tokenA, tokenB, stable }) => {
    try {
      const provider = getProvider();
      const factory = new ethers.Contract(AERODROME_CONFIG.factory, POOL_FACTORY_ABI, provider);

      const poolAddress = await factory.getPool(tokenA, tokenB, stable);
      if (poolAddress === ethers.constants.AddressZero) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              error: "Pool not found",
              tokenA,
              tokenB,
              stable,
              suggestion: `Try ${stable ? 'volatile' : 'stable'} pool instead`
            }, null, 2)
          }]
        };
      }

      const pool = new ethers.Contract(poolAddress, POOL_ABI, provider);
      const [reserves, totalSupply, token0, token1, poolStable] = await Promise.all([
        pool.getReserves(),
        pool.totalSupply(),
        pool.token0(),
        pool.token1(),
        pool.stable()
      ]);

      const [token0Info, token1Info] = await Promise.all([
        getTokenInfo(token0, provider),
        getTokenInfo(token1, provider)
      ]);

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            poolAddress,
            stable: poolStable,
            token0: {
              address: token0,
              symbol: token0Info.symbol,
              name: token0Info.name,
              decimals: token0Info.decimals,
              reserve: formatUnits(reserves.reserve0, token0Info.decimals)
            },
            token1: {
              address: token1,
              symbol: token1Info.symbol,
              name: token1Info.name,
              decimals: token1Info.decimals,
              reserve: formatUnits(reserves.reserve1, token1Info.decimals)
            },
            totalSupply: formatUnits(totalSupply, 18),
            tvl: {
              token0: formatUnits(reserves.reserve0, token0Info.decimals),
              token1: formatUnits(reserves.reserve1, token1Info.decimals),
              estimatedUSD: "Use price oracle for USD value"
            },
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get pool: ${error.message}`);
    }
  }
);

// Tool: Get quote simplified (like API endpoint)
server.tool(
  "getQuoteSimple",
  "Get a simplified price quote for a swap",
  {
    tokenIn: z.string().describe("Input token address"),
    tokenOut: z.string().describe("Output token address"),
    amountIn: z.string().describe("Amount of input token"),
    stable: z.boolean().default(false).describe("Whether to use stable pool")
  },
  async ({ tokenIn, tokenOut, amountIn, stable }) => {
    try {
      const provider = getProvider();
      const factory = new ethers.Contract(AERODROME_CONFIG.factory, POOL_FACTORY_ABI, provider);

      // Check if pool exists
      const poolAddress = await factory.getPool(tokenIn, tokenOut, stable);
      if (poolAddress === ethers.constants.AddressZero) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              error: "Pool not found",
              tokenIn,
              tokenOut,
              stable,
              suggestion: `Try ${stable ? 'volatile' : 'stable'} pool`
            }, null, 2)
          }]
        };
      }

      // Get token info
      const tokenInInfo = await getTokenInfo(tokenIn, provider);
      const tokenOutInfo = await getTokenInfo(tokenOut, provider);

      // Get quote from pool
      const pool = new ethers.Contract(poolAddress, POOL_ABI, provider);
      const amountInWei = parseUnits(amountIn, tokenInInfo.decimals);

      // Get the correct token order
      const token0 = await pool.token0();
      const isToken0 = token0.toLowerCase() === tokenIn.toLowerCase();

      // Get amount out
      const amountOut = await pool.getAmountOut(amountInWei, tokenIn);

      const amountOutFormatted = formatUnits(amountOut, tokenOutInfo.decimals);
      const rate = parseFloat(amountOutFormatted) / parseFloat(amountIn);

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            pool: poolAddress,
            stable,
            tokenIn: {
              address: tokenIn,
              symbol: tokenInInfo.symbol,
              amount: amountIn
            },
            tokenOut: {
              address: tokenOut,
              symbol: tokenOutInfo.symbol,
              amount: amountOutFormatted
            },
            rate: rate.toFixed(6),
            priceImpact: "Calculate based on reserves",
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      throw new Error(`Failed to get quote: ${error.message}`);
    }
  }
);

// Tool: Get quote via REST API (direct pool query)
server.tool(
  "getQuoteRest",
  "Get a price quote using direct REST API pool query (more reliable for cross-pool quotes)",
  {
    tokenIn: z.string().describe("Input token address"),
    tokenOut: z.string().describe("Output token address"),
    amountIn: z.string().describe("Amount of input token"),
    stable: z.boolean().default(false).describe("Whether to use stable pool")
  },
  async ({ tokenIn, tokenOut, amountIn, stable }) => {
    try {
      const provider = getProvider();

      // Get pool address
      const factory = new ethers.Contract(AERODROME_CONFIG.factory, POOL_FACTORY_ABI, provider);
      const poolAddress = await factory.getPool(tokenIn, tokenOut, stable);

      if (poolAddress === ethers.constants.AddressZero) {
        throw new Error(`No ${stable ? 'stable' : 'volatile'} pool found for this token pair`);
      }

      // Get token info
      const [tokenInInfo, tokenOutInfo] = await Promise.all([
        getTokenInfo(tokenIn, provider),
        getTokenInfo(tokenOut, provider)
      ]);

      // Get amount out directly from pool
      const pool = new ethers.Contract(poolAddress, POOL_ABI, provider);
      const amountInWei = parseUnits(amountIn, tokenInInfo.decimals);
      const amountOutWei = await pool.getAmountOut(amountInWei, tokenIn);
      const amountOutFormatted = formatUnits(amountOutWei, tokenOutInfo.decimals);

      // Get pool reserves for additional info
      const [reserve0, reserve1] = await pool.getReserves();
      const token0 = await pool.token0();

      const reserves = {
        [tokenIn]: token0.toLowerCase() === tokenIn.toLowerCase()
          ? formatUnits(reserve0, tokenInInfo.decimals)
          : formatUnits(reserve1, tokenInInfo.decimals),
        [tokenOut]: token0.toLowerCase() === tokenOut.toLowerCase()
          ? formatUnits(reserve0, tokenOutInfo.decimals)
          : formatUnits(reserve1, tokenOutInfo.decimals)
      };

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            pool: poolAddress,
            stable,
            amountIn,
            amountOut: amountOutFormatted,
            tokenIn: {
              address: tokenIn,
              symbol: tokenInInfo.symbol,
              decimals: tokenInInfo.decimals
            },
            tokenOut: {
              address: tokenOut,
              symbol: tokenOutInfo.symbol,
              decimals: tokenOutInfo.decimals
            },
            rate: (parseFloat(amountOutFormatted) / parseFloat(amountIn)).toFixed(6),
            reserves,
            chainId: AERODROME_CONFIG.chainId
          }, null, 2)
        }]
      };
    } catch (error) {
      return {
        content: [{
          type: "text",
          text: `Failed to get REST quote: ${error.message}`
        }],
        isError: true
      };
    }
  }
);

// Prompt: Suggest optimal swap route
server.prompt(
  "suggestSwap",
  {
    amount: z.string().describe("Amount to swap"),
    tokenIn: z.string().describe("Input token address or symbol"),
    tokenOut: z.string().describe("Output token address or symbol")
  },
  ({ amount, tokenIn, tokenOut }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text: `Suggest the best swap route for ${amount} ${tokenIn} to ${tokenOut} on Aerodrome Finance. Consider whether to use stable or volatile pools based on the token pair characteristics.`
      }
    }]
  })
);

// Start the server
async function startServer() {
  try {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.log("Aerodrome Finance MCP server started successfully");
  } catch (error) {
    console.error(`Failed to start server: ${error.message}`);
    process.exit(1);
  }
}

startServer();