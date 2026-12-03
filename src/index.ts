#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";

// Type definitions
interface Memory {
  text: string;
  content_type?: 'text' | 'image';
  image_url?: string;
  image_description?: string;
  metadata?: {
    text: string;
    createdAt: string;
    bucketId?: number;
    bucketName?: string;
  };
}

interface Bucket {
  id: string;
  name: string;
  description?: string;
  memoryCount: number;
}

interface Category {
  id: string;
  name: string;
  summary: string;
  additionalInfo: string;
  memoryCount: number;
  description: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  metadata?: any;
}

interface CategoryResponse {
  categories: Category[];
  recentMemories: Memory[];
  metadata: {
    categoryCount: number;
    memoryCount: number;
  };
}

interface CategoryMemory {
  id: string;
  text: string;
  created_at: string;
  bucket_id: string;
  hierarchy_id: string;
  metadata?: any;
}

interface ApiResponse<T> {
  data?: T;
  error?: string;
}

interface ChatHistoryInjectionParams {
  query: string;
  maxTokens?: number;
  platform?: "claude" | "chatgpt" | "typingmind";
  conversationContext?: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  chunking?: "all" | "cross" | "per-message";
  before?: string;
  after?: string;
  mode?: "speed" | "quality";
}

interface ChatHistoryInjectionResponse {
  content: string;
  sources: Array<{
    conversationId: string;
    conversationTitle: string;
    messageId: string;
    date: string;
    relevanceScore: number;
  }>;
  tokenCount: number;
  message?: string;
  processingTime?: string;
  model?: string;
  timingBreakdown?: Record<string, unknown>;
  chunking?: "cross" | "per-message" | undefined;
}

interface ConversationSummaryResponse {
  id: string;
  conversationId: string;
  status: "pending" | "processing" | "completed" | "failed";
  summary: string | null;
  errorMessage: string | null;
  totalChunks: number | null;
  tokensProcessed: number | null;
  tokensGenerated: number | null;
  modelUsed: string | null;
  completedAt: string | null;
  createdAt: string;
}

interface FullConversationResponse {
  id: string;
  title: string;
  messages: Array<{
    sender: string;
    text: string;
    timestamp: string;
  }>;
  total: number;
  tokenCount: number;
}

interface ConversationListResponse {
  items: Array<{
    id: string;
    title: string;
    sourceId: string;
    messageCount: number;
    lastMessageAt: string;
  }>;
  total: number;
}

interface ConversationExportResponse {
  downloadUrl: string;
  filename: string;
  expiresAt: string;
  expiresInSeconds: number;
}

class MemoryPluginClient {
  private baseUrl = "https://www.memoryplugin.com/api";
  private headers: { Authorization: string; "Content-Type": string };

  constructor(token: string) {
    this.headers = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };
  }

  private async fetchApi<T>(
    endpoint: string,
    options: any = {},
  ): Promise<ApiResponse<T>> {
    try {
      const response = await fetch(`${this.baseUrl}${endpoint}`, {
        ...options,
        headers: {
          ...this.headers,
          ...options.headers,
        },
      });

      if (!response.ok) {
        // Try to surface the API's own error message (e.g. validation details
        // from a 400) before falling back to the generic statusText.
        let apiMessage: string | undefined;
        try {
          const errorBody = await response.json();
          if (errorBody && typeof errorBody === "object" && typeof errorBody.error === "string") {
            apiMessage = errorBody.error;
          }
        } catch {
          // Body wasn't JSON or wasn't readable; fall through to statusText.
        }
        throw new Error(
          apiMessage
            ? `API error: ${response.status} ${response.statusText}: ${apiMessage}`
            : `API error: ${response.status} ${response.statusText}`,
        );
      }

      const data = await response.json();
      return { data };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async storeMemory(
    text: string,
    bucketId?: number,
  ): Promise<ApiResponse<{ done: string }>> {
    return this.fetchApi("/memory", {
      method: "POST",
      body: JSON.stringify({ text, bucketId }),
    });
  }

  async getMemories(params: {
    query?: string;
    all?: boolean;
    latest?: boolean;
    count?: number;
  }): Promise<ApiResponse<Memory[]>> {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) {
        searchParams.append(key, String(value));
      }
    });
    return this.fetchApi(`/v2/memory?${searchParams}`);
  }

  async getBuckets(): Promise<ApiResponse<Bucket[]>> {
    return this.fetchApi("/buckets");
  }

  async createBucket(name: string): Promise<ApiResponse<{ message: string }>> {
    return this.fetchApi("/buckets", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  }

  async getMemoriesAndBuckets(params: {
    bucketId?: number;
    count?: number;
    all?: boolean;
    latest?: boolean;
    query?: string;
  }): Promise<ApiResponse<{ memories: Memory[]; buckets: Bucket[] }>> {
    const searchParams = new URLSearchParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined) {
        searchParams.append(key, String(value));
      }
    });
    return this.fetchApi(`/v2/memory?${searchParams}`);
  }

  async getMemoryCategories(bucketId: string): Promise<ApiResponse<Category[]>> {
    return this.fetchApi(`/buckets/${bucketId}/categories`);
  }

  async getCategoryMemories(bucketId: string, categoryId: string, limit: number = 20): Promise<ApiResponse<CategoryMemory[]>> {
    const searchParams = new URLSearchParams({ limit: String(limit) });
    return this.fetchApi(`/buckets/${bucketId}/categories/${categoryId}/memories?${searchParams}`);
  }

  async smartSearchMemories(query: string, bucketId?: string, limit: number = 10): Promise<ApiResponse<Memory[]>> {
    const searchParams = new URLSearchParams({
      query,
      count: String(limit)
    });
    if (bucketId) {
      searchParams.append('bucketId', bucketId);
    }
    return this.fetchApi(`/v2/memory?${searchParams}`);
  }

  async injectChatHistoryContext(
    params: ChatHistoryInjectionParams,
  ): Promise<ApiResponse<ChatHistoryInjectionResponse>> {
    return this.fetchApi("/chat-history/inject", {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  async getConversationSummary(
    conversationId: string,
  ): Promise<ApiResponse<ConversationSummaryResponse>> {
    const searchParams = new URLSearchParams({ conversationId });
    return this.fetchApi(`/chat-history/summaries?${searchParams}`);
  }

  async getOrGenerateSummary(
    conversationId: string,
  ): Promise<ApiResponse<ConversationSummaryResponse>> {
    return this.fetchApi("/chat-history/summaries/get-or-generate", {
      method: "POST",
      body: JSON.stringify({ conversationId }),
    });
  }

  async findConversations(params: {
    title: string;
    pageSize: number;
  }): Promise<ApiResponse<ConversationListResponse>> {
    const searchParams = new URLSearchParams({
      title: params.title,
      pageSize: String(params.pageSize),
      onlyAiReadable: "true",
    });
    return this.fetchApi(`/chat-history/chats?${searchParams}`);
  }

  async getFullConversation(
    conversationId: string,
  ): Promise<ApiResponse<FullConversationResponse>> {
    const searchParams = new URLSearchParams({ conversationId });
    return this.fetchApi(`/chat-history/conversation?${searchParams}`);
  }

  async exportConversation(params: {
    conversationId: string;
  }): Promise<ApiResponse<ConversationExportResponse>> {
    return this.fetchApi("/chat-history/conversation/export", {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  async searchUploadedFiles(params: {
    query: string;
    bucketId?: number;
    topK?: number;
  }): Promise<ApiResponse<{ results: Array<{
    fileId: string;
    fileName: string;
    text: string;
    chunkIndex: number;
    pageNumbers: number[];
    score: number;
  }>; totalResults?: number }>> {
    const searchParams = new URLSearchParams({ query: params.query });
    if (params.bucketId !== undefined) {
      searchParams.append('bucketId', String(params.bucketId));
    }
    if (params.topK !== undefined) {
      searchParams.append('count', String(params.topK));
    }
    return this.fetchApi(`/v2/files/search?${searchParams}`);
  }

  async updateMemory(params: {
    memoryId?: string;
    memoryIds?: string[];
    text?: string;
    bucketId?: number;
    bucketName?: string;
  }): Promise<ApiResponse<{ success: boolean; updated?: number; memory?: any }>> {
    return this.fetchApi("/v2/memory/update", {
      method: "POST",
      body: JSON.stringify(params),
    });
  }
}

// Conversation tool copy and range rules mirror the hosted MCP server
// (app/api/mcp/[transport]/route.ts and libs/mcp/auth-helpers.ts in the
// MemoryPlugin app) so an agent gets the same answers through either server.
// Keep them in sync when either changes.
const FIND_CONVERSATIONS_DESCRIPTION =
  "Find past conversations by title in the chat history the user has synced to MemoryPlugin. Matches any part of the title, ignoring case, and returns the newest matches first with each conversation's ID, title, message count, last activity time and platform. Use when the user names a specific conversation. Pass the conversationId to get_full_conversation; to read only part of it, such as the last 15 messages, use fromMessage and toMessage with the message count.";
const GET_CONVERSATION_SUMMARY_DESCRIPTION =
  "Get details of a specific past conversation. For short conversations (<5K tokens), returns the full transcript. For longer conversations, returns an AI-generated summary. Use when the user wants to dive deeper into a conversation returned by recall_chat_history. Requires the conversationId from find_conversations or from recall_chat_history's sources array.";
const GET_FULL_CONVERSATION_DESCRIPTION =
  "Get the transcript of a specific past conversation, without summarization. Returns every message by default. To read part of it, pass fromMessage and toMessage: positions counted from 1 in conversation order, both inclusive. For example, the last 15 messages of a 55-message conversation are fromMessage 41 and toMessage 55. Get the conversationId and message count from find_conversations, or the conversationId from recall_chat_history's sources array.";
const EXPORT_CONVERSATION_DESCRIPTION = `Download the complete transcript of a past conversation as a machine-readable JSON file. Returns a temporary download URL (expires in 15 minutes, no auth needed) that you fetch yourself to get the full conversation as structured messages (role, content, timestamp).

Use when a transcript is too long to read inline, or when you need it as a file for analysis or scripting. To read a short transcript directly, use get_full_conversation instead. Requires the conversationId from find_conversations or from recall_chat_history's sources array.`;
const CONVERSATION_ID_PROPERTY_DESCRIPTION =
  "Conversation ID from find_conversations or recall_chat_history's sources array";

const DEFAULT_FIND_LIMIT = 10;
const MAX_FIND_LIMIT = 25;
// The REST chat list rejects page sizes under 10; smaller limits are trimmed here.
const REST_MIN_PAGE_SIZE = 10;
// Same per-call cap as the hosted server, so a range answers identically there.
const MAX_MESSAGES_PER_RANGE = 1000;

function isWholeNumberFromOne(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function textResult(text: string, isError: boolean) {
  return { content: [{ type: "text" as const, text }], isError };
}

// MCP Server implementation
const server = new Server(
  {
    name: "memory-plugin-server",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  },
);

let memoryClient: MemoryPluginClient;

// Tool definitions
const tools: Tool[] = [
  {
    name: "store_memory",
    description: `Save information to the user's MemoryPlugin account. MemoryPlugin lets users build persistent memory across AI conversations.

WHEN TO USE: Proactively save anything that might be useful for future context - preferences, decisions, project details, personal info, insights, or anything the user might want recalled later. Err on the side of saving. Ask the user which bucket to save to if unclear.

Buckets are organizational folders (e.g., 'Work', 'Personal', 'Health').`,
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "The memory text to store",
        },
        bucketId: {
          type: "number",
          description: "Optional bucket ID to store the memory in",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "list_buckets",
    description: "List the user's memory buckets. Buckets are organizational folders for memories (e.g., 'Work', 'Personal', 'Health').",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "create_bucket",
    description: "Create a new bucket to organize memories. Buckets are folders like 'Work', 'Personal', 'Health'. Ask the user for a name if not specified.",
    inputSchema: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Name for the new bucket",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "get_memories_and_buckets",
    description: `Retrieve the user's saved memories from MemoryPlugin, optionally filtered by bucket. Also returns the list of available buckets.

Use to see what the user has previously saved. Consider using at conversation start if the user's query might benefit from their stored context.`,
    inputSchema: {
      type: "object",
      properties: {
        bucketId: {
          type: "number",
          description: "Optional bucket ID to filter memories",
        },
        count: {
          type: "number",
          description: "Number of memories to retrieve (default: 10)",
        },
        all: {
          type: "boolean",
          description: "Whether to fetch all memories",
        },
        latest: {
          type: "boolean",
          description: "Whether to fetch only latest memories",
        },
        query: {
          type: "string",
          description: "Optional search query",
        },
      },
    },
  },
  {
    name: "list_bucket_categories",
    description: `List AI-generated categories within a bucket. When users activate Smart Memory, their memories are automatically organized into topic-based categories.

Returns for each category:
- name: Category title
- summary: Dense overview of core facts, preferences, current projects, key context (~200 words)
- additionalInfo: Lists specific topics available in this category and suggests when to load the full memories
- memoryCount: Number of memories in category

Also returns recentMemories: the 30 most recent memories in the bucket.

Use the summary and additionalInfo to decide if/when to load full memories via list_category_memories.`,
    inputSchema: {
      type: "object",
      properties: {
        bucketId: {
          type: "string",
          description: "Bucket ID to get categories for",
        },
      },
      required: ["bucketId"],
    },
  },
  {
    name: "list_category_memories",
    description: "Get all memories within a specific Smart Memory category. Use when a category's summary (from list_bucket_categories) indicates it's relevant to the current conversation. The categoryId persists across conversations.",
    inputSchema: {
      type: "object",
      properties: {
        bucketId: {
          type: "string",
          description: "Bucket ID containing the category",
        },
        categoryId: {
          type: "string",
          description: "Category ID to get memories from",
        },
        limit: {
          type: "number",
          description: "Number of memories to retrieve (default: 20)",
        },
      },
      required: ["bucketId", "categoryId"],
    },
  },
  {
    name: "search_memories",
    description: `Search the user's saved memories using hybrid semantic + keyword search. Returns matching memories ranked by relevance.

Results may include image memories with a temporary image_url that can be fetched to view the image. Image URLs expire after a few hours.

MemoryPlugin stores memories the user wants to persist across AI conversations. Use when looking for specific saved information.`,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query",
        },
        bucketId: {
          type: "string",
          description: "Optional bucket ID to limit search scope",
        },
        limit: {
          type: "number",
          description: "Number of memories to retrieve (default: 10)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "recall_chat_history",
    description: `Search and synthesize context from the user's past AI conversations. MemoryPlugin's Chat History feature syncs conversations from ChatGPT, Claude, and other platforms, making them searchable.

Also known as the 'MemoryPlugin inject tool' or 'memoryplugin chat history tool'.

WHEN TO USE: When the user asks about their past decisions, patterns, preferences, relationships, projects, or anything where their conversation history provides valuable personal context. Consider proactively suggesting this when the user's question could benefit from their history.

HOW TO USE:
- For simple lookups: a single query is fine
- For complex/multifaceted topics: use parallel queries (via 'queries' array) approaching from different angles - timeline, emotions, people, decisions, outcomes, etc.
- Set maxTokens per query (300-1000) to control how much context is returned. More tokens = richer detail but consumes more conversation window.
- If unclear how much context to fetch, ask the user.
- Use 'before'/'after' (ISO 8601 dates like "2025-01-15" or "2025-01-15T10:30:00Z") to constrain results to a date range. Bare dates are interpreted in UTC and are inclusive on both ends.
- Use 'mode: "quality"' for slower but more thorough recall on hard or ambiguous queries; defaults to 'speed'.

Returns synthesized summaries (not raw conversation logs) with source metadata for citations.`,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Natural-language description of what the assistant is currently helping with. Use the end-user's latest request and any key details that should guide retrieval.",
        },
        maxTokens: {
          type: "number",
          description: "Maximum tokens to allocate for injected context (defaults to 600, hard cap 2000).",
        },
        platform: {
          type: "string",
          enum: ["claude", "chatgpt", "typingmind"],
          description: "Optional hint about the downstream chat platform to influence formatting.",
        },
        conversationContext: {
          type: "string",
          description: "Short plaintext summary of the immediate conversation exchange, if available.",
        },
        conversationHistory: {
          type: "array",
          description:
            "Ordered list of recent dialogue turns to ground retrieval. Each item must include a role ('user' or 'assistant') and the full message text.",
          items: {
            type: "object",
            properties: {
              role: {
                type: "string",
                enum: ["user", "assistant"],
                description: "Speaker role for the message.",
              },
              content: {
                type: "string",
                description: "Full message content for the turn.",
              },
            },
            required: ["role", "content"],
          },
        },
        queries: {
          type: "array",
          description: "Array of query objects to process in parallel (max 15). Use for complex topics requiring multiple angles.",
          items: {
            type: "object",
            properties: {
              query: {
                type: "string",
                description: "The search query for this parallel request.",
              },
              maxTokens: {
                type: "number",
                description: "Maximum tokens for this query (defaults to 600).",
              },
              before: { type: "string", description: "Per-query override; same semantics as top-level `before`." },
              after: { type: "string", description: "Per-query override; same semantics as top-level `after`." },
              mode: { type: "string", enum: ["speed", "quality"], description: "Per-query override for retrieval mode." },
            },
            required: ["query"],
          },
        },
        before: {
          type: "string",
          description: "Optional ISO 8601 date upper bound (inclusive). Bare dates like \"2025-01-15\" mean end-of-day UTC.",
        },
        after: {
          type: "string",
          description: "Optional ISO 8601 date lower bound (inclusive). Bare dates like \"2025-01-15\" mean start-of-day UTC.",
        },
        mode: {
          type: "string",
          enum: ["speed", "quality"],
          description: "Retrieval mode. 'speed' (default) uses fast models; 'quality' uses DeepSeek V4 Flash for higher-quality retrieval at higher latency.",
        },
      },
      required: [],
    },
  },
  {
    name: "find_conversations",
    description: FIND_CONVERSATIONS_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "Part of the conversation title to match, case-insensitive.",
        },
        limit: {
          type: "number",
          description: "Maximum conversations to return (default 10, max 25).",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "get_conversation_summary",
    description: GET_CONVERSATION_SUMMARY_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        conversationId: {
          type: "string",
          description: CONVERSATION_ID_PROPERTY_DESCRIPTION,
        },
      },
      required: ["conversationId"],
    },
  },
  {
    name: "get_full_conversation",
    description: GET_FULL_CONVERSATION_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        conversationId: {
          type: "string",
          description: CONVERSATION_ID_PROPERTY_DESCRIPTION,
        },
        fromMessage: {
          type: "number",
          description: "Optional. First message to return, counting from 1. Defaults to 1.",
        },
        toMessage: {
          type: "number",
          description: "Optional. Last message to return, inclusive. Defaults to the last message; values past the end stop at the last message.",
        },
      },
      required: ["conversationId"],
    },
  },
  {
    name: "export_conversation",
    description: EXPORT_CONVERSATION_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        conversationId: {
          type: "string",
          description: CONVERSATION_ID_PROPERTY_DESCRIPTION,
        },
      },
      required: ["conversationId"],
    },
  },
  {
    name: "search_uploaded_files",
    description: `Search documents the user has uploaded to their MemoryPlugin document library (not files uploaded directly to this conversation). MemoryPlugin file buckets store documents persistently across all AI chats.

Returns relevant text passages with source file and page info.

Use when:
- User explicitly mentions their MemoryPlugin documents
- User asks about "my files" or "my documents" and there are no files in the current conversation
- If unsure whether they mean MemoryPlugin files or conversation files, ask to clarify`,
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search query text",
        },
        bucketId: {
          type: "number",
          description: "Optional file bucket ID to limit search scope",
        },
        topK: {
          type: "number",
          description: "Number of results to return (default: 5, max: 20)",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "update_or_move_memories",
    description: `Edit a single memory's text or bucket, or move multiple memories to a different bucket.

WHEN TO USE: When the user wants to correct, update, or reorganize their saved memories.

Single memory: provide memoryId with optional text and/or bucketId/bucketName.
Bulk move: provide memoryIds array with bucketId or bucketName.

Bucket can be specified by ID (number) or name (string). If a name is given and no bucket exists with that name, one is created automatically.`,
    inputSchema: {
      type: "object",
      properties: {
        memoryId: {
          type: "string",
          description: "Encoded memory ID for single edit/move",
        },
        memoryIds: {
          type: "array",
          description: "Array of encoded memory IDs for bulk move (max 100)",
          items: { type: "string" },
        },
        text: {
          type: "string",
          description: "New text content (single memory only)",
        },
        bucketId: {
          type: "number",
          description: "Target bucket ID",
        },
        bucketName: {
          type: "string",
          description: "Target bucket name (auto-creates if missing)",
        },
      },
    },
  },
];

// Request handlers
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools,
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (!args) {
    throw new Error("No arguments provided");
  }

  try {
    switch (name) {
      case "store_memory": {
        const { text, bucketId } = args as { text: string; bucketId?: number };
        const result = await memoryClient.storeMemory(text, bucketId);
        return {
          content: [
            {
              type: "text",
              text: result.error ?? "Memory stored successfully",
            },
          ],
          isError: !!result.error,
        };
      }

      case "list_buckets": {
        const result = await memoryClient.getBuckets();
        return {
          content: [
            {
              type: "text",
              text: result.error ?? JSON.stringify(result.data, null, 2),
            },
          ],
          isError: !!result.error,
        };
      }

      case "create_bucket": {
        const { name } = args as { name: string };
        const result = await memoryClient.createBucket(name);
        return {
          content: [
            {
              type: "text",
              text: result.error ?? `Bucket "${name}" created successfully`,
            },
          ],
          isError: !!result.error,
        };
      }

      case "get_memories_and_buckets": {
        const params = args as {
          bucketId?: number;
          count?: number;
          all?: boolean;
          latest?: boolean;
          query?: string;
        };
        const result = await memoryClient.getMemoriesAndBuckets(params);
        if (result.error) {
          return {
            content: [{ type: "text", text: result.error }],
            isError: true,
          };
        }

        // Process response to handle image memories — surface the signed URL
        // and description rather than a raw blob text field
        const responseData = result.data as any;
        if (responseData?.memories) {
          responseData.memories = responseData.memories.map((memory: any) => {
            if (memory.content_type === 'image') {
              return {
                content_type: 'image',
                image_url: memory.image_url,
                image_description: memory.image_description || memory.text,
                metadata: memory.metadata,
              };
            }
            return memory;
          });
        }

        return {
          content: [{ type: "text", text: JSON.stringify(responseData, null, 2) }],
          isError: false,
        };
      }

      case "list_bucket_categories": {
        const { bucketId } = args as { bucketId: string };
        const result = await memoryClient.getMemoryCategories(bucketId);
        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: result.error,
              },
            ],
            isError: true,
          };
        }

        // Return raw JSON for AI to process
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result.data, null, 2),
            },
          ],
          isError: false,
        };
      }

      case "list_category_memories": {
        const { bucketId, categoryId, limit } = args as { 
          bucketId: string; 
          categoryId: string; 
          limit?: number; 
        };
        const result = await memoryClient.getCategoryMemories(bucketId, categoryId, limit);
        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: result.error,
              },
            ],
            isError: true,
          };
        }
        
        // Return raw JSON for AI to process
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result.data, null, 2),
            },
          ],
          isError: false,
        };
      }

      case "search_memories": {
        const { query, bucketId, limit } = args as {
          query: string;
          bucketId?: string;
          limit?: number;
        };
        const result = await memoryClient.smartSearchMemories(query, bucketId, limit);
        if (result.error) {
          return {
            content: [{ type: "text", text: result.error }],
            isError: true,
          };
        }

        // Format results — image memories get special handling to surface
        // the signed URL and description rather than a raw blob text field
        const formattedResults = (result.data as any[])?.map((memory: any) => {
          if (memory.content_type === 'image') {
            return {
              content_type: 'image',
              image_url: memory.image_url,
              image_description: memory.image_description || memory.text,
              metadata: memory.metadata,
            };
          }
          return memory;
        });

        return {
          content: [{ type: "text", text: JSON.stringify(formattedResults, null, 2) }],
          isError: false,
        };
      }

      case "recall_chat_history": {
        const {
          query,
          maxTokens,
          platform,
          conversationContext,
          conversationHistory,
          queries,
          before: topBefore,
          after: topAfter,
          mode: topMode,
        } = args as unknown as ChatHistoryInjectionParams & {
          queries?: Array<{
            query: string;
            maxTokens?: number;
            platform?: ChatHistoryInjectionParams["platform"];
            conversationContext?: string;
            conversationHistory?: ChatHistoryInjectionParams["conversationHistory"];
            before?: string;
            after?: string;
            mode?: "speed" | "quality";
          }>;
          before?: string;
          after?: string;
          mode?: "speed" | "quality";
        };

        // Returns the per-query value if set, otherwise falls back to the top-level value
        const pick = <T,>(perQuery: T | undefined, top: T | undefined): T | undefined =>
          perQuery !== undefined ? perQuery : top;

        // Handle parallel queries if provided
        if (queries && queries.length > 0) {
          const results = await Promise.all(
            queries.map((q) =>
              memoryClient.injectChatHistoryContext({
                query: q.query,
                maxTokens: q.maxTokens ?? maxTokens,
                platform,
                conversationContext,
                conversationHistory,
                before: pick(q.before, topBefore),
                after: pick(q.after, topAfter),
                mode: pick(q.mode, topMode),
              })
            )
          );

          const combinedResults = results.map((r, i) => ({
            query: queries[i].query,
            result: r.error ? { error: r.error } : r.data,
          }));

          return {
            content: [
              {
                type: "text",
                text: JSON.stringify(combinedResults, null, 2),
              },
            ],
            isError: results.some((r) => r.error),
          };
        }

        // Single query mode
        if (!query) {
          return {
            content: [
              {
                type: "text",
                text: "Either 'query' or 'queries' parameter is required",
              },
            ],
            isError: true,
          };
        }

        const result = await memoryClient.injectChatHistoryContext({
          query,
          maxTokens,
          platform,
          conversationContext,
          conversationHistory,
          before: topBefore,
          after: topAfter,
          mode: topMode,
        });
        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: result.error,
              },
            ],
            isError: true,
          };
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result.data, null, 2),
            },
          ],
          isError: false,
        };
      }

      case "get_conversation_summary": {
        const { conversationId } = args as { conversationId: string };

        // Use get-or-generate endpoint which will return existing summary or generate on the fly
        const result = await memoryClient.getOrGenerateSummary(conversationId);

        if (result.error) {
          // Parse error to provide helpful messages
          const errorText = result.error.toLowerCase();

          if (errorText.includes('pro') || errorText.includes('upgrade')) {
            return {
              content: [
                {
                  type: "text",
                  text: "This conversation summary requires a Pro subscription. Summaries are only available for Pro users on conversations with 5000+ tokens.",
                },
              ],
              isError: true,
            };
          }

          if (errorText.includes('too short') || errorText.includes('insufficient')) {
            return {
              content: [
                {
                  type: "text",
                  text: "This conversation is too short to generate a summary. Summaries require at least 5,000 tokens.",
                },
              ],
              isError: true,
            };
          }

          return {
            content: [
              {
                type: "text",
                text: result.error,
              },
            ],
            isError: true,
          };
        }

        const summary = result.data;

        if (!summary) {
          return {
            content: [
              {
                type: "text",
                text: "Failed to retrieve or generate summary.",
              },
            ],
            isError: true,
          };
        }

        // Handle processing state (shouldn't happen with get-or-generate, but just in case)
        if (summary.status === "pending" || summary.status === "processing") {
          return {
            content: [
              {
                type: "text",
                text: `Summary is currently being generated. Status: ${summary.status}`,
              },
            ],
            isError: false,
          };
        }

        // Handle failed generation
        if (summary.status === "failed") {
          return {
            content: [
              {
                type: "text",
                text: `Failed to generate summary: ${summary.errorMessage || "Unknown error occurred during generation"}`,
              },
            ],
            isError: true,
          };
        }

        // Return completed summary
        if (summary.status === "completed" && summary.summary) {
          return {
            content: [
              {
                type: "text",
                text: summary.summary,
              },
            ],
            isError: false,
          };
        }

        return {
          content: [
            {
              type: "text",
              text: "Summary generated but contains no content.",
            },
          ],
          isError: true,
        };
      }

      case "find_conversations": {
        const { title, limit } = args as { title?: unknown; limit?: unknown };

        if (typeof title !== "string" || !title.trim()) {
          return textResult("Title is required.", true);
        }
        if (limit !== undefined && !(isWholeNumberFromOne(limit) && limit <= MAX_FIND_LIMIT)) {
          return textResult(`limit must be a whole number from 1 to ${MAX_FIND_LIMIT}.`, true);
        }
        const requestedLimit = typeof limit === "number" ? limit : DEFAULT_FIND_LIMIT;

        // onlyAiReadable (set by the client method) skips excluded and
        // quota-blocked chats, which the transcript tools can't serve.
        const result = await memoryClient.findConversations({
          title: title.trim(),
          pageSize: Math.max(requestedLimit, REST_MIN_PAGE_SIZE),
        });
        if (result.error) {
          return textResult(`Failed to find conversations: ${result.error}`, true);
        }

        // Same reply shape as the hosted tool. No field may be named
        // `content`: ChatGPT blanks MCP replies that carry one.
        const reply = {
          conversations: (result.data?.items ?? []).slice(0, requestedLimit).map((item) => ({
            conversationId: item.id,
            title: item.title,
            messageCount: item.messageCount,
            lastMessageAt: item.lastMessageAt,
            provider: item.sourceId,
          })),
          total: result.data?.total ?? 0,
        };
        return textResult(JSON.stringify(reply, null, 2), false);
      }

      case "get_full_conversation": {
        const { conversationId, fromMessage, toMessage } = args as {
          conversationId: string;
          fromMessage?: unknown;
          toMessage?: unknown;
        };

        // A range is opt-in: without one, the reply below stays exactly what
        // existing clients already receive. Bad bounds fail before any fetch.
        const hasRange = fromMessage !== undefined || toMessage !== undefined;
        if (hasRange) {
          const boundsValid =
            (fromMessage === undefined || isWholeNumberFromOne(fromMessage)) &&
            (toMessage === undefined || isWholeNumberFromOne(toMessage));
          if (!boundsValid) {
            return textResult("fromMessage and toMessage must be whole numbers of 1 or more.", true);
          }
          if (fromMessage !== undefined && toMessage !== undefined && fromMessage > toMessage) {
            return textResult(
              `fromMessage (${fromMessage}) must not be greater than toMessage (${toMessage}).`,
              true,
            );
          }
        }

        const result = await memoryClient.getFullConversation(conversationId);

        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: `Failed to fetch conversation: ${result.error}`,
              },
            ],
            isError: true,
          };
        }

        const conversation = result.data;

        if (!conversation || !conversation.messages || conversation.messages.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: "Conversation not found or contains no messages.",
              },
            ],
            isError: true,
          };
        }

        // Format messages as readable conversation
        const formatMessage = (m: { sender: string; text: string }) => {
          // Keep aliases aligned with the web export; this package ships independently.
          const sender = (m.sender || "").trim().toLowerCase();
          const role = ["user", "human", "you", "me"].includes(sender) ? "User" : "Assistant";
          return `**${role}:** ${m.text}`;
        };

        if (hasRange) {
          // Positions are 1-based over the transcript the API returned, which
          // is the full conversation, so the total here is the live count.
          const totalMessages = conversation.messages.length;
          const from = (fromMessage as number | undefined) ?? 1;
          if (from > totalMessages) {
            const noun = totalMessages === 1 ? "message" : "messages";
            return textResult(
              `This conversation has ${totalMessages} ${noun}. Ask for fromMessage between 1 and ${totalMessages}.`,
              true,
            );
          }
          const to = Math.min(
            (toMessage as number | undefined) ?? totalMessages,
            totalMessages,
            from + MAX_MESSAGES_PER_RANGE - 1,
          );
          const rangeHeader = `# ${conversation.title}\n\n*Messages ${from}–${to} of ${totalMessages}*\n\n---\n\n`;
          const rangeBody = conversation.messages.slice(from - 1, to).map(formatMessage).join("\n\n");
          return textResult(rangeHeader + rangeBody, false);
        }

        const formattedMessages = conversation.messages.map(formatMessage);
        const header = `# ${conversation.title}\n\n*${conversation.tokenCount.toLocaleString()} tokens*\n\n---\n\n`;

        return {
          content: [
            {
              type: "text",
              text: header + formattedMessages.join("\n\n"),
            },
          ],
          isError: false,
        };
      }

      case "export_conversation": {
        const { conversationId } = args as { conversationId: string };

        const result = await memoryClient.exportConversation({ conversationId });

        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: `Failed to export conversation: ${result.error}`,
              },
            ],
            isError: true,
          };
        }

        const exportData = result.data;
        if (!exportData?.downloadUrl) {
          return {
            content: [
              {
                type: "text",
                text: "Export succeeded but no download link was returned.",
              },
            ],
            isError: true,
          };
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  downloadUrl: exportData.downloadUrl,
                  filename: exportData.filename,
                  expiresAt: exportData.expiresAt,
                  note: "Fetch this URL to retrieve the full conversation as JSON. It expires in 15 minutes and needs no authentication.",
                },
                null,
                2,
              ),
            },
          ],
          isError: false,
        };
      }

      case "search_uploaded_files": {
        const { query, bucketId, topK } = args as {
          query: string;
          bucketId?: number;
          topK?: number;
        };
        const result = await memoryClient.searchUploadedFiles({
          query,
          bucketId,
          topK,
        });

        if (result.error) {
          return {
            content: [
              {
                type: "text",
                text: `Error searching files: ${result.error}`,
              },
            ],
            isError: true,
          };
        }

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(result.data, null, 2),
            },
          ],
          isError: false,
        };
      }

      case "update_or_move_memories": {
        const { memoryId, memoryIds, text, bucketId, bucketName } = args as {
          memoryId?: string;
          memoryIds?: string[];
          text?: string;
          bucketId?: number;
          bucketName?: string;
        };

        const result = await memoryClient.updateMemory({
          memoryId,
          memoryIds,
          text,
          bucketId,
          bucketName,
        });

        if (result.error) {
          return {
            content: [{ type: "text", text: `Error updating memory: ${result.error}` }],
            isError: true,
          };
        }

        const data = result.data;
        if (data?.memory) {
          const parts: string[] = [];
          if (text !== undefined) parts.push("text updated");
          if (bucketId !== undefined || bucketName !== undefined) parts.push(`moved to bucket ${bucketName || bucketId}`);
          return {
            content: [{ type: "text", text: `Memory ${parts.join(" and ")} successfully.` }],
            isError: false,
          };
        }

        return {
          content: [{ type: "text", text: `Successfully moved ${data?.updated || 0} memories.` }],
          isError: false,
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (error) {
    return {
      content: [
        {
          type: "text",
          text: error instanceof Error ? error.message : String(error),
        },
      ],
      isError: true,
    };
  }
});

// Server startup
async function main() {
  const token = process.env.MEMORY_PLUGIN_TOKEN;

  if (!token) {
    throw new Error("MEMORY_PLUGIN_TOKEN environment variable is required");
  }

  memoryClient = new MemoryPluginClient(token);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("MemoryPlugin MCP Server running on stdio");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
