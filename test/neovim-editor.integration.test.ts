import { afterEach, beforeEach, expect, test } from "bun:test";
import type { KeybindingsManager as AppKeybindingsManager } from "@earendil-works/pi-coding-agent";
import {
  CombinedAutocompleteProvider,
  type EditorTheme,
  KeybindingsManager,
  type TUI,
  TUI_KEYBINDINGS,
} from "@earendil-works/pi-tui";
import { NeovimEditor } from "../src/editor";

const ENTER = "\r";
const CTRL_ENTER = "\x1b[13;5u";
const ESCAPE = "\x1b";

const plain = (text: string) => text;
const theme: EditorTheme = {
  borderColor: plain,
  selectList: { selectedPrefix: plain, selectedText: plain, description: plain, scrollInfo: plain, noMatch: plain },
};

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for the Neovim editor");
    await Bun.sleep(10);
  }
}

// The editor starts Neovim with the user's configuration; use an empty one.
const appName = process.env.NVIM_APPNAME;
beforeEach(() => {
  process.env.NVIM_APPNAME = "pi-neovim-editor-test";
});
afterEach(() => {
  if (appName === undefined) delete process.env.NVIM_APPNAME;
  else process.env.NVIM_APPNAME = appName;
});

async function withEditor(
  submitKey: "enter" | "ctrl+enter",
  run: (editor: NeovimEditor, submitted: string[], shows: (text: string) => boolean) => Promise<void>,
): Promise<void> {
  const tui = {
    terminal: { rows: 40, columns: 80, write: () => undefined },
    requestRender: () => undefined,
    getShowHardwareCursor: () => true,
    setShowHardwareCursor: () => undefined,
  } as unknown as TUI;
  const keybindings = new KeybindingsManager(TUI_KEYBINDINGS, { "tui.input.submit": submitKey });
  const editor = new NeovimEditor(tui, theme, keybindings as unknown as AppKeybindingsManager, {
    cwd: process.cwd(),
    notify: () => undefined,
  });
  editor.setAutocompleteProvider(
    new CombinedAutocompleteProvider([{ name: "skill:skill-name", description: "Test skill" }], process.cwd()),
  );
  const submitted: string[] = [];
  editor.onSubmit = (text) => submitted.push(text);
  const shows = (text: string) => editor.render(80).join("\n").includes(text);

  try {
    await waitFor(() => shows(" INSERT "));
    await run(editor, submitted, shows);
  } finally {
    await editor.dispose();
  }
}

for (const [submitKey, submitData] of [
  ["enter", ENTER],
  ["ctrl+enter", CTRL_ENTER],
] as const) {
  test(`${submitKey} runs an open command line instead of submitting the prompt`, async () => {
    await withEditor(submitKey, async (editor, submitted, shows) => {
      editor.handleInput("one two");
      await waitFor(() => editor.getText() === "one two");
      editor.handleInput(ESCAPE);
      await waitFor(() => shows(" NORMAL "));

      editor.handleInput(":s/one/1/");
      await waitFor(() => shows(" COMMAND "));
      editor.handleInput(submitData);
      await waitFor(() => editor.getText() === "1 two" && shows(" NORMAL "));
      expect(submitted).toEqual([]);

      editor.handleInput(":w");
      await waitFor(() => shows(" COMMAND "));
      editor.handleInput(submitData);
      await waitFor(() => submitted.length > 0);
      expect(submitted).toEqual(["1 two"]);
      await waitFor(() => editor.getText() === "" && shows(" INSERT "));
    });
  });

  test(`Enter completes a suggested command without submitting when ${submitKey} submits`, async () => {
    await withEditor(submitKey, async (editor, submitted, shows) => {
      editor.handleInput("/skill-na");
      await waitFor(() => shows("Test skill"));
      editor.handleInput(ENTER);
      await waitFor(() => editor.getText() === "/skill:skill-name ");
      await Bun.sleep(50);
      expect(submitted).toEqual([]);

      editor.handleInput(submitData);
      expect(submitted).toEqual(["/skill:skill-name"]);
    });
  });

  test(`Enter on a fully typed command submits only if it is the submit key (${submitKey})`, async () => {
    await withEditor(submitKey, async (editor, submitted, shows) => {
      editor.handleInput("/skill:skill-name");
      await waitFor(() => shows("Test skill"));
      editor.handleInput(ENTER);
      if (submitKey === "enter") {
        expect(submitted).toEqual(["/skill:skill-name"]);
      } else {
        await waitFor(() => editor.getText() === "/skill:skill-name ");
        expect(submitted).toEqual([]);
      }
    });
  });
}
