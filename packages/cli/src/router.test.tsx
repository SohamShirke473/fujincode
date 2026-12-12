import { expect, test } from "bun:test";
import { testRender } from "@opentui/react/test-utils";
import { act } from "react";
import { RouterProvider } from "react-router";
import { createAppRouter } from "./router.tsx";

test("navigates from Home -> NewSession -> Session with initial message and shows loading + bot reply", async () => {
  let resolveReply: ((value: string) => void) | null = null;

  const router = createAppRouter({
    createSessionId: () => "sess-123",
    respond: async ({ message, agent }) =>
      new Promise<string>((resolve) => {
        resolveReply = resolve;
        void message;
        void agent;
      }),
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 80,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    expect(router.state.location.pathname).toBe("/");
    expect(setup.captureCharFrame()).toContain(
      "What would you like to work on?",
    );
    expect(setup.captureCharFrame()).toContain("[build]");

    // Type message and submit on Home
    await act(async () => {
      await setup.mockInput.typeText("hello fujin");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(20);
    });
    await setup.renderOnce();

    // Redirected through /sessions/new to /sessions/sess-123
    expect(router.state.location.pathname).toBe("/sessions/sess-123");

    const loadingFrame = setup.captureCharFrame();
    expect(loadingFrame).toContain("hello fujin");
    expect(loadingFrame).toContain("Thinking...");
    expect(loadingFrame).toContain("Generating response");

    // Resolve assistant reply
    await act(async () => {
      resolveReply?.("Hi there from Fujin!");
      await Bun.sleep(20);
    });
    await setup.renderOnce();

    const doneFrame = setup.captureCharFrame();
    expect(doneFrame).toContain("Hi there from Fujin!");
    expect(doneFrame).toContain("claude-sonnet-4");
    expect(doneFrame).not.toContain("Thinking...");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("renders ErrorMessage when responder fails and re-enables InputBar", async () => {
  const router = createAppRouter({
    createSessionId: () => "sess-err",
    respond: async () => {
      throw new Error("API rate limit exceeded");
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 80,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();

    await act(async () => {
      await setup.mockInput.typeText("trigger error");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(20);
    });
    await setup.renderOnce();

    const frame = setup.captureCharFrame();
    expect(frame).toContain("trigger error");
    expect(frame).toContain("error");
    expect(frame).toContain("API rate limit exceeded");
    expect(frame).not.toContain("Thinking...");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});

test("Tab cycles agents and carries active agent into new session", async () => {
  const seenAgents: string[] = [];
  const router = createAppRouter({
    createSessionId: () => "sess-agent",
    respond: async ({ agent }) => {
      seenAgents.push(agent);
      return `handled by ${agent}`;
    },
  });

  const setup = await testRender(<RouterProvider router={router} />, {
    width: 80,
    height: 24,
    exitOnCtrlC: false,
  });

  try {
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("[build]");

    await act(async () => {
      setup.mockInput.pressTab();
      await Bun.sleep(20);
    });
    await setup.renderOnce();
    expect(setup.captureCharFrame()).toContain("[plan]");

    await act(async () => {
      await setup.mockInput.typeText("plan this feature");
    });
    await act(async () => {
      setup.mockInput.pressEnter();
      await Bun.sleep(20);
    });
    await setup.renderOnce();

    const frame = setup.captureCharFrame();
    expect(seenAgents).toEqual(["plan"]);
    expect(frame).toContain("handled by plan");
    expect(frame).toContain("[plan]");
  } finally {
    act(() => {
      setup.renderer.destroy();
    });
  }
});
