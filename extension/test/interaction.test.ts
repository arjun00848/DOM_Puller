// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clickElement,
  findTarget,
  pressKey,
  scrollPage,
  typeText,
} from "../src/content/interaction.js";
import { BridgeError } from "../src/shared/errors.js";

const FIXTURE = `
  <div id="app">
    <button id="send" type="button">Send</button>
    <button id="send-long" type="button">Send message</button>
    <div role="button" id="menu" aria-label="Open menu">...</div>
    <div class="message">Hello there</div>
    <div class="message">General Kenobi</div>
    <input id="msg" type="text" />
    <div id="compose" contenteditable="true"></div>
  </div>
`;

function reset(): void {
  document.documentElement.innerHTML = "<head></head><body></body>";
  document.body.innerHTML = FIXTURE;
}

beforeEach(() => {
  reset();
});

describe("findTarget", () => {
  it("finds an interactive element by visible text and prefers it", () => {
    const { element, match } = findTarget(document, { text: "Send" });
    expect(element.id).toBe("send");
    expect(match.role).toBe("button");
    expect(match.matchCount).toBeGreaterThan(0);
  });

  it("matches by accessible name (aria-label)", () => {
    const { element } = findTarget(document, { text: "Open menu" });
    expect(element.id).toBe("menu");
  });

  it("honours exact matching", () => {
    const { element } = findTarget(document, { text: "Send", exact: true });
    expect(element.id).toBe("send");
  });

  it("selects the nth match by index", () => {
    const { element, match } = findTarget(document, { text: "Hello there", index: 0 });
    expect(element.className).toBe("message");
    expect(match.matchCount).toBeGreaterThanOrEqual(1);
  });

  it("narrows a selector by text", () => {
    const { element } = findTarget(document, { selector: "button", text: "message" });
    expect(element.id).toBe("send-long");
  });

  it("throws ELEMENT_NOT_FOUND when nothing matches", () => {
    try {
      findTarget(document, { text: "does-not-exist-anywhere" });
      throw new Error("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(BridgeError);
      expect((error as BridgeError).code).toBe("ELEMENT_NOT_FOUND");
    }
  });
});

describe("clickElement", () => {
  it("dispatches a click to the located element", () => {
    const handler = vi.fn();
    document.getElementById("send")?.addEventListener("click", handler);
    const result = clickElement(document, { text: "Send" });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(result.action).toBe("click");
    expect(result.button).toBe("left");
    expect(result.matched.tag).toBe("button");
  });
});

describe("typeText", () => {
  it("writes into an input and fires input/change events", () => {
    const input = document.getElementById("msg") as HTMLInputElement;
    const onInput = vi.fn();
    input.addEventListener("input", onInput);
    const result = typeText(document, { selector: "#msg" }, "hello", { clear: true });
    expect(input.value).toBe("hello");
    expect(onInput).toHaveBeenCalled();
    expect(result.action).toBe("type");
    expect(result.submitted).toBe(false);
  });

  it("appends text when clear is not set", () => {
    const input = document.getElementById("msg") as HTMLInputElement;
    input.value = "hi ";
    typeText(document, { selector: "#msg" }, "there");
    expect(input.value).toBe("hi there");
  });

  it("presses Enter after typing when submit is requested", () => {
    const input = document.getElementById("msg") as HTMLInputElement;
    const onKeyDown = vi.fn();
    input.addEventListener("keydown", onKeyDown);
    const result = typeText(document, { selector: "#msg" }, "yo", { submit: true });
    expect(result.submitted).toBe(true);
    expect(onKeyDown).toHaveBeenCalled();
    expect((onKeyDown.mock.calls[0]?.[0] as KeyboardEvent).key).toBe("Enter");
  });

  it("writes into a contenteditable region", () => {
    const compose = document.getElementById("compose") as HTMLDivElement;
    typeText(document, { selector: "#compose" }, "Hi", { clear: true });
    expect(compose.textContent).toBe("Hi");
  });

  it("rejects a non-editable element", () => {
    expect(() => typeText(document, { selector: ".message" }, "nope")).toThrow(/not an input/i);
  });
});

describe("pressKey", () => {
  it("dispatches a key event to the located element", () => {
    const onKeyDown = vi.fn();
    document.getElementById("send")?.addEventListener("keydown", onKeyDown);
    const result = pressKey(document, { selector: "#send" }, "Enter");
    expect(onKeyDown).toHaveBeenCalled();
    expect(result.key).toBe("Enter");
    expect(result.matched?.tag).toBe("button");
  });

  it("targets the active element when no locator is given", () => {
    const input = document.getElementById("msg") as HTMLInputElement;
    const onKeyDown = vi.fn();
    input.addEventListener("keydown", onKeyDown);
    input.focus();
    pressKey(document, null, "Escape");
    expect(onKeyDown).toHaveBeenCalled();
  });
});

describe("scrollPage", () => {
  it("reports scroll result metadata", () => {
    const scrollBy = vi.fn();
    Object.defineProperty(window, "scrollBy", { value: scrollBy, configurable: true });
    const result = scrollPage(document, null, { direction: "down", amount: 300 });
    expect(result.action).toBe("scroll");
    expect(result.direction).toBe("down");
    expect(scrollBy).toHaveBeenCalledWith({ left: 0, top: 300, behavior: "auto" });
    expect(typeof result.scrollY).toBe("number");
  });

  it("scrolls a located element into view", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      value: scrollIntoView,
      configurable: true,
    });
    const result = scrollPage(document, { text: "Hello there" });
    expect(scrollIntoView).toHaveBeenCalled();
    expect(result.action).toBe("scroll");
  });
});
