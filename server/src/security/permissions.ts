import {
  ACTIONS,
  READ_ONLY_ACTIONS,
  WRITE_ACTIONS_SET,
  type ActionName,
} from "@bridge/shared";
import { BridgeError } from "../shared/errors.js";

const KNOWN_ACTIONS: ReadonlySet<string> = new Set<string>(ACTIONS);
const READ_ONLY_SET: ReadonlySet<string> = new Set<string>(READ_ONLY_ACTIONS);

export interface CapabilityPolicy {
  readonly mode: "read-only" | "read-write";
  readonly allowWrite: boolean;
  readonly allowedActions: ReadonlySet<string>;
}

export const DEFAULT_POLICY: CapabilityPolicy = {
  mode: "read-only",
  allowWrite: false,
  allowedActions: READ_ONLY_SET,
};

export function makePolicy(allowWrite: boolean): CapabilityPolicy {
  return allowWrite
    ? { mode: "read-write", allowWrite: true, allowedActions: KNOWN_ACTIONS }
    : DEFAULT_POLICY;
}

/** True when the action name is part of the protocol (read or write). */
export function isKnownAction(action: string): action is ActionName {
  return KNOWN_ACTIONS.has(action);
}

/** True when the action mutates page or browser state. */
export function isWriteAction(action: string): boolean {
  return WRITE_ACTIONS_SET.has(action);
}

export function isAllowedAction(action: string, allowWrite: boolean): action is ActionName {
  if (!isKnownAction(action)) return false;
  return READ_ONLY_SET.has(action) || allowWrite;
}

/**
 * Rejects unknown actions outright. Known write actions are refused unless the
 * caller has explicitly opted into write mode via BRIDGE_ALLOW_WRITE.
 */
export function assertActionAllowed(
  action: string,
  allowWrite: boolean,
): asserts action is ActionName {
  if (!isKnownAction(action)) {
    throw new BridgeError(
      "INVALID_REQUEST",
      `Action '${action}' is not permitted by the bridge`,
    );
  }
  if (isWriteAction(action) && !allowWrite) {
    throw new BridgeError(
      "WRITE_DISABLED",
      "Write actions are disabled. Restart the bridge with BRIDGE_ALLOW_WRITE=true to enable click/type/key/scroll.",
      { action },
    );
  }
}

/** Backwards-compatible alias used by older call sites. */
export function assertReadOnlyAction(action: string): asserts action is ActionName {
  assertActionAllowed(action, false);
}
