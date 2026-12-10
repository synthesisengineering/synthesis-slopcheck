import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import Ajv2020 from "ajv/dist/2020.js";
import { schemas } from "./machine-api.mjs";

import { installationSettings } from "./installation-settings.mjs";

const env = installationSettings(process.env);

const api = new URL(env.STORY_REVIEW_API_URL || "http://127.0.0.1:8080/");
const loopback = api.hostname === "localhost" || api.hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(api.hostname);
if ((api.protocol !== "https:" && !(api.protocol === "http:" && loopback)) ||
    api.username || api.password || api.search || api.hash) {
  throw new Error("Use an HTTPS service address, or HTTP on loopback. Put the service token in the environment.");
}
api.pathname = api.pathname.replace(/\/?$/, "/");
const token = env.STORY_REVIEW_API_TOKEN;
if (!token) throw new Error("Set STORY_REVIEW_API_TOKEN for this installation.");

const empty = {type:"object", properties:{}, additionalProperties:false};
const requestSchema = schemas["review-input"];
const reviewTool = {
  name:"review_article", title:"Review an article",
  description:"Send one article and optional independent reporting to this installation’s configured reviewer. This may incur a provider charge. Returns five passage-backed ratings and separate source findings. Reuse idempotencyKey to recover a prior request.",
  inputSchema:{...requestSchema, properties:{...requestSchema.properties,
    idempotencyKey:{type:"string",pattern:"^[A-Za-z0-9._:-]{1,200}$"},
    expectedFingerprint:{type:"string",pattern:"^[a-f0-9]{64}$"}}},
  outputSchema:schemas["review-result"],
  annotations:{readOnlyHint:false, destructiveHint:false, idempotentHint:false, openWorldHint:true},
};
const metadataTool = {
  name:"get_review_configuration", title:"Read the reviewer configuration",
  description:"Read the selected reviewer, settings and rubric fingerprint without sending a draft or incurring a charge.",
  inputSchema:empty, outputSchema:schemas["review-meta"],
  annotations:{readOnlyHint:true, destructiveHint:false, idempotentHint:true, openWorldHint:false},
};
const ajv = new Ajv2020();
const validators = new Map([metadataTool, reviewTool].map(tool =>
  [tool.name, {input:ajv.compile(tool.inputSchema),output:ajv.compile(tool.outputSchema)}]));
const server = new Server({name:"synthesis-story-review",version:"1.0.0"}, {capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema, () => ({tools:[metadataTool,reviewTool]}));
server.setRequestHandler(CallToolRequestSchema, async ({params}, extra) => {
  const validate = validators.get(params.name);
  if (!validate) throw new McpError(ErrorCode.InvalidParams, "Unknown Synthesis Story Review tool.");
  const args = params.arguments ?? {};
  if (!validate.input(args)) throw new McpError(ErrorCode.InvalidParams, "The input does not match this tool’s schema.");
  const headers = {"Authorization":"Bearer " + token};
  let path = "v1/reviews/meta";
  let init = {method:"GET"};
  if (params.name === reviewTool.name) {
    const {idempotencyKey, expectedFingerprint, ...input} = args;
    path = "v1/reviews";
    headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
    if (expectedFingerprint) headers["X-SlopCheck-Review-Fingerprint"] = expectedFingerprint;
    init = {method:"POST", body:JSON.stringify(input)};
  }
  try {
    const response = await fetch(new URL(path,api), {...init, headers, signal:extra.signal, redirect:"error"});
    const body = await response.json();
    if (!response.ok) {
      const error = body?.error;
      const message = typeof error?.code === "string" && typeof error.message === "string"
        ? JSON.stringify(error) : "The self-hosted service returned HTTP " + response.status + ".";
      return {isError:true, content:[{type:"text", text:message}]};
    }
    if (!validate.output(body)) throw new Error("Schema mismatch.");
    return {structuredContent:body, content:[{type:"text",text:JSON.stringify(body)}]};
  } catch {
    return {isError:true,content:[{type:"text",text:"The service did not return a valid review response. Retry with the same operation key to check its status."}]};
  }
});
await server.connect(new StdioServerTransport());
