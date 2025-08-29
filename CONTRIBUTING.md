<div align="center">

# Contributing to Aerodrome Finance MCP Server

**Thank you for your interest in contributing to the Aerodrome Finance MCP Server!**

This document provides guidelines and instructions for contributing to this project.

</div>

## Code of Conduct

Please be respectful and considerate of others when contributing to this project. We aim to foster an inclusive and welcoming community for all developers in the DeFi space.

## How to Contribute

### Reporting Bugs

If you find a bug, please create an issue on GitHub with the following information:

- A clear, descriptive title
- A detailed description of the bug
- Steps to reproduce the bug
- Expected behavior
- Actual behavior
- Any relevant logs or screenshots
- Your environment (OS, Node.js version, npm version)
- Transaction hashes if applicable

### Suggesting Enhancements

If you have an idea for an enhancement, please create an issue on GitHub with the following information:

- A clear, descriptive title
- A detailed description of the enhancement
- Any relevant examples or mockups
- Why this enhancement would be useful for the Aerodrome Finance ecosystem
- Potential implementation approach

### Pull Requests

1. Fork the repository
2. Create a new branch for your feature or bugfix (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Run tests to ensure your changes don't break existing functionality
5. Commit your changes (`git commit -m 'feat: add amazing feature'`)
6. Push to the branch (`git push origin feature/amazing-feature`)
7. Open a Pull Request. Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) as your PR's title

## Development Setup

1. Clone your fork of the repository
2. Install dependencies: `npm install`
3. Create a `.env` file with your credentials (see README.md)
4. Test the server: `npm start`
5. Test the MCP server: `npm run mcp`

## Coding Standards

- Follow the existing code style (JavaScript/Node.js conventions)
- Write clear, descriptive commit messages
- Add JSDoc comments to your code where necessary
- Write tests for new features when applicable
- Update documentation when necessary
- Use meaningful variable and function names
- Keep functions small and focused on a single responsibility

## Adding New MCP Tools

If you want to add a new tool to the Aerodrome Finance MCP server, follow these steps:

### 1. Create the Tool Handler

Add your tool handler in the `mcp/index.js` file:

```javascript
// Define your tool schema
const yourToolSchema = z.object({
  parameterOne: z.string().describe("Description of parameter"),
  parameterTwo: z.number().optional().describe("Optional parameter"),
});

// Add tool to the tools list
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    // ... existing tools
    {
      name: "yourToolName",
      description: "Clear description of what your tool does",
      inputSchema: zodToJsonSchema(yourToolSchema),
    },
  ],
}));
```

### 2. Implement the Tool Logic

Add your tool implementation in the CallToolRequestSchema handler:

```javascript
case "yourToolName": {
  const params = yourToolSchema.parse(args);
  
  try {
    // Implement your tool logic here
    const result = await performOperation(params);
    
    return {
      content: [{
        type: "text",
        text: JSON.stringify(result, null, 2)
      }]
    };
  } catch (error) {
    throw new McpError(
      ErrorCode.InternalError,
      `Failed to execute operation: ${error.message}`
    );
  }
}
```

### 3. Add Tests

Create test cases for your new tool:

```javascript
// test-your-tool.js
const testYourTool = async () => {
  const response = await fetch('http://localhost:8080/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'yourToolName',
        arguments: {
          parameterOne: 'value',
          parameterTwo: 123
        }
      },
      id: 1
    })
  });
  
  const result = await response.json();
  console.log('Tool result:', result);
};
```

### 4. Update Documentation

- Add your tool to the README.md tools section
- Include example usage in the Examples section
- Add relevant prompts for AI assistants

## Testing Guidelines

### Running Tests

```bash
# Run all tests
npm test

# Test specific functionality
node test-http-api.js
node test-mcp.js
node test-swap.js
```

### Writing Tests

- Test both success and failure cases
- Include edge cases
- Test with various parameter combinations
- Verify error messages are helpful

## Smart Contract Integration

When adding features that interact with new smart contracts:

1. Add the contract ABI to the appropriate section in `mcp/index.js`
2. Add contract addresses to the `AERODROME_CONFIG` object
3. Implement proper error handling for contract calls
4. Test on testnet before mainnet integration
5. Document gas estimation considerations

## Environment Variables

When adding new environment variables:

1. Update the `.env.example` file
2. Document in README.md
3. Add validation in the code
4. Provide sensible defaults where appropriate

## Documentation

- Keep README.md up to date
- Use clear, concise language
- Include code examples
- Update API documentation for new endpoints
- Add JSDoc comments for new functions

## Security Considerations

- Never commit private keys or sensitive data
- Validate all user inputs
- Use parameterized queries for any database operations
- Implement rate limiting for public endpoints
- Follow security best practices for DeFi applications
- Review dependencies for vulnerabilities

## Performance Guidelines

- Optimize for gas efficiency
- Implement caching where appropriate
- Use batch operations when possible
- Monitor RPC rate limits
- Profile code for bottlenecks

## Submitting Your Contribution

Before submitting:

1. Ensure all tests pass
2. Update documentation
3. Check for linting issues
4. Verify no sensitive data is included
5. Write a clear PR description

## Getting Help

If you need help with your contribution:

- Check existing issues and PRs
- Ask questions in the issue tracker
- Reach out to maintainers
- Join our Discord community

## Recognition

Contributors will be recognized in:

- The project README
- Release notes
- Our website (if applicable)

Thank you for helping improve the Aerodrome Finance MCP Server!

---

<div align="center">

**Built by [Tairon.ai](https://tairon.ai/) team**

</div>