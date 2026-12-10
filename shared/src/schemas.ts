import { z } from "zod";
import {
  ACTIONS,
  ERROR_CODES,
  EVENTS,
  MAX_ELEMENTS_DEFAULT,
  MAX_MESSAGE_BYTES,
  MAX_SELECTOR_LENGTH,
  MAX_TEXT_LENGTH_DEFAULT,
  MAX_REQUEST_TIMEOUT_MS,
  MIN_REQUEST_TIMEOUT_MS,
} from "./constants.js";

export const ActionSchema = z.enum(ACTIONS);
export const ErrorCodeSchema = z.enum(ERROR_CODES);
export const EventNameSchema = z.enum(EVENTS);

/** Reject strings that are absurdly long to bound memory usage. */
const boundedString = (max = 10_000) => z.string().max(max);

export const ExtractionOptionsSchema = z
  .object({
    includeHidden: z.boolean(),
    includeNavigation: z.boolean(),
    includeFooter: z.boolean(),
    includeImages: z.boolean(),
    includeLinks: z.boolean(),
    includeForms: z.boolean(),
    maxTextLength: z.number().int().min(16).max(100_000).default(MAX_TEXT_LENGTH_DEFAULT),
    maxElements: z.number().int().min(1).max(MAX_ELEMENTS_DEFAULT * 5).default(MAX_ELEMENTS_DEFAULT),
    mainContentOnly: z.boolean(),
    maxDepth: z.number().int().min(1).max(100).default(40),
  })
  .partial()
  .strict();

export type ExtractionOptionsInput = z.infer<typeof ExtractionOptionsSchema>;

export const ErrorDetailSchema = z
  .object({
    code: ErrorCodeSchema,
    message: boundedString(2_000),
    details: z.unknown().optional(),
  })
  .strict();

export const TabScopedPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    options: ExtractionOptionsSchema.optional(),
    forceRefresh: z.boolean().optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .optional(),
  })
  .strict();

export const SearchPagePayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    query: z.string().min(1).max(1_000),
    caseSensitive: z.boolean().optional(),
    maxResults: z.number().int().min(1).max(200).optional(),
    options: ExtractionOptionsSchema.optional(),
  })
  .strict();

export const SelectedTextPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
  })
  .strict();

export const AccessibilityPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    maxDepth: z.number().int().min(1).max(100).optional(),
    maxNodes: z.number().int().min(1).max(5_000).optional(),
  })
  .strict();

export const EmptyPayloadSchema = z.object({}).strict();

/**
 * Locates a single element by CSS selector and/or visible text / accessible name.
 * When both are supplied the selector narrows the candidate set and the text
 * matches within it. `index` picks the nth best match when several qualify.
 */
export const TargetLocatorSchema = z
  .object({
    selector: boundedString(MAX_SELECTOR_LENGTH).optional(),
    text: z.string().min(1).max(2_000).optional(),
    exact: z.boolean().optional(),
    role: boundedString(60).optional(),
    tag: boundedString(60).optional(),
    index: z.number().int().min(0).max(999).optional(),
    includeHidden: z.boolean().optional(),
  })
  .strict()
  .refine((value) => Boolean(value.selector) || Boolean(value.text), {
    message: "Provide a selector and/or text to locate the element",
  });

export type TargetLocatorInput = z.infer<typeof TargetLocatorSchema>;

const MouseButtonSchema = z.enum(["left", "right", "middle"]);
const ModifierSchema = z.enum(["Alt", "Control", "Meta", "Shift"]);

export const ClickPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    target: TargetLocatorSchema,
    button: MouseButtonSchema.optional(),
    clickCount: z.number().int().min(1).max(3).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .optional(),
  })
  .strict();

export const TypePayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    target: TargetLocatorSchema,
    text: z.string().max(20_000),
    clear: z.boolean().optional(),
    submit: z.boolean().optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .optional(),
  })
  .strict();

export const PressKeyPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    target: TargetLocatorSchema.optional(),
    key: z.string().min(1).max(40),
    modifiers: z.array(ModifierSchema).max(4).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .optional(),
  })
  .strict();

export const ScrollPayloadSchema = z
  .object({
    tabId: z.number().int().nonnegative().optional(),
    target: TargetLocatorSchema.optional(),
    direction: z.enum(["up", "down", "left", "right"]).optional(),
    amount: z.number().int().min(1).max(100_000).optional(),
    to: z.enum(["top", "bottom"]).optional(),
    behavior: z.enum(["auto", "smooth"]).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(MIN_REQUEST_TIMEOUT_MS)
      .max(MAX_REQUEST_TIMEOUT_MS)
      .optional(),
  })
  .strict();

/** Per-action request payload contracts. */
export const ActionPayloadSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("GET_ACTIVE_TAB"), payload: EmptyPayloadSchema.optional() }),
  z.object({ action: z.literal("LIST_TABS"), payload: EmptyPayloadSchema.optional() }),
  z.object({ action: z.literal("GET_TAB_METADATA"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_PAGE_CONTENT"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_DOM_SNAPSHOT"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("REFRESH_PAGE_SNAPSHOT"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_HEADINGS"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_LINKS"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_TABLES"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_IMAGES"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("EXTRACT_METADATA"), payload: TabScopedPayloadSchema.optional() }),
  z.object({ action: z.literal("SEARCH_PAGE"), payload: SearchPagePayloadSchema }),
  z.object({ action: z.literal("GET_SELECTED_TEXT"), payload: SelectedTextPayloadSchema.optional() }),
  z.object({
    action: z.literal("GET_ACCESSIBILITY_TREE"),
    payload: AccessibilityPayloadSchema.optional(),
  }),
  z.object({ action: z.literal("CLICK_ELEMENT"), payload: ClickPayloadSchema }),
  z.object({ action: z.literal("TYPE_TEXT"), payload: TypePayloadSchema }),
  z.object({ action: z.literal("PRESS_KEY"), payload: PressKeyPayloadSchema }),
  z.object({ action: z.literal("SCROLL_PAGE"), payload: ScrollPayloadSchema }),
]);

export type ActionPayload = z.infer<typeof ActionPayloadSchema>;

/* -------------------------------------------------------------------------- */
/* WebSocket envelopes                                                        */
/* -------------------------------------------------------------------------- */

export const RegisterMessageSchema = z
  .object({
    type: z.literal("REGISTER"),
    clientId: z.string().min(1).max(100),
    version: z.string().min(1).max(50),
    protocolVersion: z.string().min(1).max(50),
    token: z.string().min(1).max(512),
  })
  .strict();

export const RegisterAckSchema = z
  .object({
    type: z.literal("REGISTER_ACK"),
    success: z.boolean(),
    sessionId: z.string().optional(),
    serverVersion: z.string(),
    protocolVersion: z.string(),
    error: ErrorDetailSchema.optional(),
  })
  .strict();

export const PingSchema = z
  .object({
    type: z.literal("PING"),
    id: z.string().max(128).optional(),
    timestamp: z.number().optional(),
  })
  .strict();

export const PongSchema = z
  .object({
    type: z.literal("PONG"),
    id: z.string().max(128).optional(),
    timestamp: z.number().optional(),
  })
  .strict();

export const RequestMessageSchema = z
  .object({
    type: z.literal("REQUEST"),
    requestId: z.string().min(1).max(128),
    action: ActionSchema,
    payload: z.unknown().optional(),
    timeoutMs: z.number().int().min(MIN_REQUEST_TIMEOUT_MS).max(MAX_REQUEST_TIMEOUT_MS).optional(),
  })
  .strict();

export const ResponseMessageSchema = z
  .object({
    type: z.literal("RESPONSE"),
    requestId: z.string().min(1).max(128),
    success: z.boolean(),
    data: z.unknown().optional(),
    error: ErrorDetailSchema.optional(),
    durationMs: z.number().nonnegative().optional(),
    cached: z.boolean().optional(),
  })
  .strict();

export const EventMessageSchema = z
  .object({
    type: z.literal("EVENT"),
    event: EventNameSchema,
    timestamp: z.number(),
    data: z.unknown().optional(),
  })
  .strict();

/** Messages sent by the extension to the server. */
export const ClientMessageSchema = z.discriminatedUnion("type", [
  RegisterMessageSchema,
  ResponseMessageSchema,
  EventMessageSchema,
  PingSchema,
  PongSchema,
]);

/** Messages sent by the server to the extension. */
export const ServerMessageSchema = z.discriminatedUnion("type", [
  RegisterAckSchema,
  RequestMessageSchema,
  PingSchema,
  PongSchema,
]);

export type RegisterMessage = z.infer<typeof RegisterMessageSchema>;
export type RegisterAck = z.infer<typeof RegisterAckSchema>;
export type RequestMessage = z.infer<typeof RequestMessageSchema>;
export type ResponseMessage = z.infer<typeof ResponseMessageSchema>;
export type EventMessage = z.infer<typeof EventMessageSchema>;
export type PingMessage = z.infer<typeof PingSchema>;
export type PongMessage = z.infer<typeof PongSchema>;
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

export interface ParseResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
}

export function parseClientMessage(raw: unknown): ParseResult<ClientMessage> {
  const result = ClientMessageSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: formatZodError(result.error) };
  return { ok: true, value: result.data };
}

export function parseServerMessage(raw: unknown): ParseResult<ServerMessage> {
  const result = ServerMessageSchema.safeParse(raw);
  if (!result.success) return { ok: false, error: formatZodError(result.error) };
  return { ok: true, value: result.data };
}

export function parseActionPayload(action: unknown, payload: unknown): ParseResult<unknown> {
  const result = ActionPayloadSchema.safeParse({ action, payload: payload ?? {} });
  if (!result.success) return { ok: false, error: formatZodError(result.error) };
  return { ok: true, value: result.data.payload };
}

export function parseExtractionOptions(raw: unknown): ParseResult<ExtractionOptionsInput> {
  const result = ExtractionOptionsSchema.safeParse(raw ?? {});
  if (!result.success) return { ok: false, error: formatZodError(result.error) };
  return { ok: true, value: result.data };
}

/** Basic guard used before JSON.parse to avoid parsing gigantic frames. Browser-safe (no Node Buffer). */
const sizeEncoder = new TextEncoder();

export function withinSizeLimit(raw: string | Uint8Array): boolean {
  const size = typeof raw === "string" ? sizeEncoder.encode(raw).byteLength : raw.byteLength;
  return size <= MAX_MESSAGE_BYTES;
}
