#!/usr/bin/env node
// Load .env file if it exists
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const { randomUUID } = require('crypto');
const axios = require('axios');
const { ethers } = require('ethers');

const app = express();
const PORT = process.env.PORT || 8080;

console.log('🚀 Starting Aerodrome Finance MCP Server...');
console.log(`📍 Port: ${PORT}`);
console.log(`🔑 WALLET_PRIVATE_KEY configured: ${process.env.WALLET_PRIVATE_KEY ? 'Yes' : 'No'}`);
console.log(`🌐 BASE_RPC_URL: ${process.env.BASE_RPC_URL || 'https://mainnet.base.org'}`);

app.use(cors());
app.use(express.json({ limit: '10mb' }));

let mcpProcess = null;
let mcpInitialized = false;
const pendingRequests = new Map();

// Contract addresses
const CONTRACTS = {
  router: '0xcF77a3Ba9A5CA399B7c97c74d54e5b1Beb874E43',
  factory: '0x420DD381b31aEf6683db6B902084cB0FFECe40Da',
  weth: '0x4200000000000000000000000000000000000006',
  aero: '0x940181a94A35A4569E4529A3CDfB74e38FD98631',
  usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
};

async function initializeMCP() {
  return new Promise((resolve, reject) => {
    console.log('Initializing MCP...');
    console.log('Environment for MCP:', {
      WALLET_PRIVATE_KEY: process.env.WALLET_PRIVATE_KEY ? 'Set' : 'Not set',
      BASE_RPC_URL: process.env.BASE_RPC_URL ? 'Set' : 'Using default'
    });
    
    mcpProcess = spawn('node', ['./mcp/index.js'], {
      env: {
        ...process.env,
        WALLET_PRIVATE_KEY: process.env.WALLET_PRIVATE_KEY || '',
        BASE_RPC_URL: process.env.BASE_RPC_URL || 'https://mainnet.base.org'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });

    let buffer = '';
    let initTimeout = setTimeout(() => {
      reject(new Error('MCP initialization timeout'));
    }, 30000);
    
    mcpProcess.stdout.on('data', (data) => {
      buffer += data.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      
      for (const line of lines) {
        if (line.trim()) {
          try {
            const response = JSON.parse(line);
            
            if (response.id === 'init' && response.result) {
              clearTimeout(initTimeout);
              console.log('✅ MCP initialized');
              
              // Send initialized notification
              mcpProcess.stdin.write(JSON.stringify({
                jsonrpc: '2.0',
                method: 'notifications/initialized',
                params: {}
              }) + '\n');
              
              // Mark as initialized after notification
              setTimeout(() => {
                mcpInitialized = true;
                console.log('✅ MCP ready for requests');
              }, 500);
              
              resolve(response.result);
            }
            
            if (response.id && pendingRequests.has(response.id)) {
              const { resolve } = pendingRequests.get(response.id);
              pendingRequests.delete(response.id);
              resolve(response);
            }
          } catch (e) {
            // Ignore parse errors for non-JSON lines
          }
        }
      }
    });

    mcpProcess.stderr.on('data', (data) => {
      console.error('MCP stderr:', data.toString());
    });

    mcpProcess.on('error', (err) => {
      clearTimeout(initTimeout);
      console.error('MCP error:', err);
      reject(err);
    });

    mcpProcess.on('exit', (code) => {
      console.log(`MCP exited: ${code}`);
      mcpInitialized = false;
    });

    // Send initialize request
    setTimeout(() => {
      mcpProcess.stdin.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: {
            name: 'aerodrome-mcp-http-server',
            version: '1.0.0'
          }
        },
        id: 'init'
      }) + '\n');
    }, 1000);
  });
}

async function sendMCPRequest(method, params = {}) {
  if (!mcpInitialized) {
    throw new Error('MCP not initialized');
  }

  return new Promise((resolve, reject) => {
    const id = randomUUID();
    const timeout = setTimeout(() => {
      pendingRequests.delete(id);
      reject(new Error('Request timeout'));
    }, 30000);
    
    pendingRequests.set(id, {
      resolve: (response) => {
        clearTimeout(timeout);
        resolve(response);
      },
      reject
    });
    
    mcpProcess.stdin.write(JSON.stringify({
      jsonrpc: '2.0',
      method,
      params,
      id
    }) + '\n');
  });
}

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'Aerodrome Finance MCP Server',
    version: '1.0.0',
    status: mcpInitialized ? 'operational' : 'offline',
    chain: 'Base',
    endpoints: ['/health', '/info', '/mcp', '/api/quote']
  });
});

// Health check endpoint
app.get('/health', (req, res) => {
  const healthy = mcpInitialized || mcpProcess !== null;
  res.status(healthy ? 200 : 503).json({ 
    status: healthy ? 'healthy' : 'unhealthy',
    service: 'Aerodrome Finance MCP',
    version: '1.0.0',
    chain: 'Base',
    timestamp: new Date().toISOString()
  });
});

// Info endpoint
app.get('/info', (req, res) => {
  res.json({
    name: 'Aerodrome Finance MCP',
    description: 'MCP server for interacting with Aerodrome Finance DEX on Base chain',
    version: '1.0.0',
    capabilities: [
      'getTokenInfo',
      'getPoolInfo', 
      'getAllPools',
      'getQuote',
      'getQuoteSimple',
      'getQuoteRest',
      'executeSwap',
      'addLiquidity',
      'getWalletBalances'
    ],
    contracts: CONTRACTS
  });
});

// MCP Protocol endpoint (JSON-RPC)
app.post('/mcp', async (req, res) => {
  try {
    const { jsonrpc, method, params, id, tool } = req.body;

    // Handle legacy format (tool + params)
    if (tool && !method) {
      if (!mcpInitialized) {
        return res.status(503).json({
          error: 'MCP not ready',
          message: 'Please wait for initialization'
        });
      }

      try {
        const response = await sendMCPRequest('tools/call', {
          name: tool,
          arguments: params || {}
        });

        return res.json({
          result: response.result,
          error: response.error || null
        });
      } catch (error) {
        return res.status(500).json({
          error: error.message
        });
      }
    }

    // Handle standard JSON-RPC format
    if (jsonrpc !== '2.0') {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Invalid Request' },
        id: id || null
      });
    }

    switch (method) {
      case 'initialize':
        res.json({
          jsonrpc: '2.0',
          result: {
            protocolVersion: '2024-11-05',
            serverInfo: {
              name: 'Aerodrome Finance MCP',
              version: '1.0.0'
            },
            capabilities: { tools: {} }
          },
          id
        });
        break;

      case 'tools/list':
        if (!mcpInitialized) throw new Error('MCP not ready');
        const listResponse = await sendMCPRequest('tools/list');
        res.json({
          jsonrpc: '2.0',
          result: listResponse.result,
          id
        });
        break;

      case 'tools/call':
        if (!mcpInitialized) throw new Error('MCP not ready');
        const callResponse = await sendMCPRequest('tools/call', params);
        res.json({
          jsonrpc: '2.0',
          result: callResponse.result,
          id
        });
        break;

      default:
        res.status(404).json({
          jsonrpc: '2.0',
          error: { code: -32601, message: `Method not found: ${method}` },
          id
        });
    }
  } catch (error) {
    console.error('MCP error:', error);
    res.status(500).json({
      jsonrpc: '2.0',
      error: { code: -32603, message: error.message },
      id: req.body.id || null
    });
  }
});

// MCP Discovery endpoint (GET)
app.get('/mcp', (req, res) => {
  res.json({
    name: 'Aerodrome Finance MCP',
    version: '1.0.0',
    protocol_version: '2024-11-05',
    endpoint: '/mcp',
    status: mcpInitialized ? 'ready' : 'offline',
    tools: mcpInitialized ? [
      'getServiceInfo',
      'getTokenInfo',
      'getPoolInfo',
      'getPoolByTokens',
      'getAllPools',
      'getQuote',
      'getQuoteSimple',
      'getQuoteRest',
      'executeSwap',
      'addLiquidity',
      'getWalletBalances'
    ] : []
  });
});

// REST API endpoint for quotes (convenience endpoint)
app.get('/api/quote', async (req, res) => {
  try {
    const { tokenIn, tokenOut, amountIn, stable = 'false' } = req.query;
    
    if (!tokenIn || !tokenOut || !amountIn) {
      return res.status(400).json({
        error: 'Missing required parameters: tokenIn, tokenOut, amountIn'
      });
    }

    // Direct implementation for quote without MCP
    const provider = new ethers.providers.JsonRpcProvider(
      process.env.BASE_RPC_URL || 'https://mainnet.base.org'
    );

    const routerAbi = [
      'function getAmountOut(uint256 amountIn, address tokenIn, address tokenOut) view returns (uint256 amount, bool stable)'
    ];

    const router = new ethers.Contract(CONTRACTS.router, routerAbi, provider);
    
    const amountInWei = ethers.utils.parseUnits(amountIn, 18);
    const isStable = stable === 'true';
    
    // Get pool and quote
    const factoryAbi = [
      'function getPool(address tokenA, address tokenB, bool stable) view returns (address pool)'
    ];
    
    const factory = new ethers.Contract(CONTRACTS.factory, factoryAbi, provider);
    const poolAddress = await factory.getPool(tokenIn, tokenOut, isStable);
    
    if (poolAddress === ethers.constants.AddressZero) {
      return res.status(404).json({
        error: 'Pool not found for this token pair'
      });
    }

    // Get amount out
    const poolAbi = [
      'function getAmountOut(uint256 amountIn, address tokenIn) view returns (uint256)'
    ];
    
    const pool = new ethers.Contract(poolAddress, poolAbi, provider);
    const amountOutWei = await pool.getAmountOut(amountInWei, tokenIn);
    
    res.json({
      pool: poolAddress,
      stable: isStable,
      amountIn: amountIn,
      amountOut: ethers.utils.formatUnits(amountOutWei, 6), // Assuming USDC with 6 decimals
      tokenIn,
      tokenOut
    });
  } catch (error) {
    console.error('Quote error:', error);
    res.status(500).json({
      error: error.message
    });
  }
});

// Initialize MCP
initializeMCP()
  .then(() => console.log('✅ MCP ready'))
  .catch((error) => {
    console.error('⚠️ MCP init failed:', error.message);
    console.log('Server will run with limited functionality');
  });

// Start server
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 Aerodrome Finance MCP Server running on port ${PORT}`);
  console.log('📍 Health check: http://localhost:' + PORT + '/health');
  console.log('📍 Info: http://localhost:' + PORT + '/info');
  console.log('📍 MCP endpoint: http://localhost:' + PORT + '/mcp');
  console.log('📍 API Quote: http://localhost:' + PORT + '/api/quote');
  console.log('\n✨ Ready for traffic!\n');
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down...');
  server.close(() => console.log('HTTP server closed'));
  if (mcpProcess) mcpProcess.kill('SIGTERM');
  setTimeout(() => process.exit(0), 5000);
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down...');
  server.close(() => console.log('HTTP server closed'));
  if (mcpProcess) mcpProcess.kill('SIGTERM');
  setTimeout(() => process.exit(0), 5000);
});