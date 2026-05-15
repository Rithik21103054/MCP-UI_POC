import express from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import { createUIResource } from '@mcp-ui/server';

const app = express();
const port = 4000;

app.use(
  cors({
    origin: '*',
    exposedHeaders: ['Mcp-Session-Id'],
    allowedHeaders: ['Content-Type', 'mcp-session-id'],
  })
);

app.use(express.json());

/**
 * Store active transports by session ID
 */
const transports = new Map<string, StreamableHTTPServerTransport>();

/**
 * POST /mcp
 * Handles:
 * - initialize
 * - tool calls
 * - all client -> server MCP communication
 */
app.post('/mcp', async (req, res) => {
  try {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;

    let transport: StreamableHTTPServerTransport;

    /**
     * Existing session
     */
    if (sessionId && transports.has(sessionId)) {
      transport = transports.get(sessionId)!;
    }

    /**
     * New initialize request
     */
    else if (!sessionId && isInitializeRequest(req.body)) {
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),

        onsessioninitialized: (sid) => {
          transports.set(sid, transport);
          console.log(`✅ MCP Session initialized: ${sid}`);
        },
      });

      /**
       * Cleanup closed sessions
       */
      transport.onclose = () => {
        if (transport.sessionId) {
          console.log(`❌ MCP Session closed: ${transport.sessionId}`);
          transports.delete(transport.sessionId);
        }
      };

      /**
       * Create MCP server for this session
       */
      const server = new McpServer({
        name: 'typescript-server-walkthrough',
        version: '1.0.0',
      });

      /**
       * Register greet tool
       */
      server.registerTool(
        'greet',
        {
          title: 'Greet',
          description: 'A simple MCP-UI greeting tool',
          inputSchema: {},
        },
        async () => {
          /**
           * MCP-UI Resource
           * Replace localhost:5173 with your frontend URL
           */
          const uiResource = await createUIResource({
            uri: 'ui://greeting',

            content: {
              type: 'externalUrl',

              // IMPORTANT:
              // This URL must allow iframe embedding
              iframeUrl: 'https://www.wikipedia.org',
            },

            encoding: 'text',
          });

          return {
            content: [
              {
                type: 'text',
                text: 'Opening Greeting UI...',
              },
            ],

            /**
             * MCP-UI metadata
             */
            _meta: {
              ui: uiResource,
            },
          };
        }
      );

      /**
       * Connect MCP server to transport
       */
      await server.connect(transport);
    }

    /**
     * Invalid request
     */
    else {
      return res.status(400).json({
        error: {
          message: 'Bad Request: No valid session ID provided',
        },
      });
    }

    /**
     * Handle MCP request
     */
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error('❌ POST /mcp error:', error);

    res.status(500).json({
      error: {
        message: 'Internal Server Error',
      },
    });
  }
});

/**
 * Shared GET + DELETE handler
 */
const handleSessionRequest = async (
  req: express.Request,
  res: express.Response
) => {
  try {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;

    if (!sessionId || !transports.has(sessionId)) {
      return res.status(404).send('Session not found');
    }

    const transport = transports.get(sessionId)!;

    await transport.handleRequest(req, res);
  } catch (error) {
    console.error('❌ Session request error:', error);

    res.status(500).send('Internal Server Error');
  }
};

/**
 * GET /mcp
 * Long-lived SSE stream
 */
app.get('/mcp', handleSessionRequest);

/**
 * DELETE /mcp
 * Explicit session termination
 */
app.delete('/mcp', handleSessionRequest);

/**
 * Start server
 */
app.listen(port, () => {
  console.log(`🚀 MCP Server running at: http://localhost:${port}`);
  console.log(`📡 MCP endpoint: http://localhost:${port}/mcp`);
});