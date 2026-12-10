export * from "@bridge/shared";

import type { ResponseMessage } from "@bridge/shared";

export interface ExtensionConnectionStatus {
  connected: boolean;
  extensionCount: number;
  sessionId: string | null;
  extensionVersion: string | null;
  protocolVersion: string | null;
  extensionId: string | null;
  connectedAt: string | null;
  lastPongAt: string | null;
  pendingRequests: number;
}

export interface PendingRequest {
  requestId: string;
  sessionId: string;
  action: string;
  createdAt: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (value: ResponseMessage) => void;
  reject: (reason: Error) => void;
}
