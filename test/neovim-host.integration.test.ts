import { expect, test } from "bun:test";
import { NeovimHost } from "../src/nvim-host";

// biome-ignore lint/suspicious/noControlCharactersInRegex: this strips terminal protocol sequences from assertions.
const terminalSequence = /\x1b(?:\[[0-?]*[ -/]*[@-~]|_[^\x07]*\x07)/g;
const stripAnsi = (value: string) => value.replace(terminalSequence, "");

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for embedded Neovim state");
    await Bun.sleep(10);
  }
}

test("a real embedded Neovim owns editing, state synchronization, and shutdown", async () => {
  let latestText = "";
  let latestDisplayHeight = 0;
  let exitRequests = 0;
  const errors: string[] = [];
  const messages: Array<{ text: string; kind: string }> = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: (state) => {
      latestText = state.lines.join("\n");
      latestDisplayHeight = state.displayHeight;
    },
    onSubmit: () => undefined,
    onRequestExit: () => {
      exitRequests += 1;
    },
    onError: (message) => errors.push(message),
    onMessage: (text, kind) => messages.push({ text, kind }),
    onExit: () => undefined,
    onRender: () => undefined,
  });

  try {
    await host.start(50, 8);
    expect(host.isReady).toBe(true);
    expect(host.grid.size).toEqual({ width: 50, height: 8 });
    expect(latestDisplayHeight).toBe(1);
    await waitFor(() => host.grid.cursorShape === "vertical");
    expect(host.mode).toBe("insert");
    expect(host.isPlainNormal).toBe(false);

    host.resize(12, 8);
    await waitFor(() => host.grid.size.width === 12);
    await host.setState(["abcdefghijklmnopqrstuvwx"], 0, 0);
    await waitFor(() => latestText === "abcdefghijklmnopqrstuvwx" && latestDisplayHeight > 1);
    await host.setText("");
    host.resize(50, 8);
    await waitFor(() => host.grid.size.width === 50 && latestText === "");

    expect(host.grid.cursorShape).toBe("vertical");
    const insertFrame = host.grid.render(false).join("\n");
    expect(insertFrame).not.toContain("-- INSERT --");
    expect(insertFrame).not.toContain("[Pi Prompt]");
    host.sendKeys("hello world<Esc>0dw");
    await waitFor(() => latestText === "world");
    expect(host.text).toBe("world");
    expect(host.grid.cursorShape).toBe("block");

    host.sendKeys(":");
    await waitFor(() => host.mode.startsWith("cmdline"));
    expect(host.isPlainNormal).toBe(false);
    expect(host.grid.render(false).join("\n")).toContain(":");
    host.sendKeys("<Esc>");
    await waitFor(() => host.mode === "normal");
    expect(host.isPlainNormal).toBe(true);

    host.sendKeys(":echoerr 'Pi message test'<CR>");
    await waitFor(() => messages.some(({ text }) => text.includes("Pi message test")));
    expect(messages.at(-1)?.kind).toMatch(/err|emsg/i);

    await host.setState(["emoji 😀", "second"], 0, 8);
    await waitFor(() => latestText === "emoji 😀\nsecond" && latestDisplayHeight === 2);
    await host.insertText("!");
    await waitFor(() => latestText === "emoji 😀!\nsecond");

    await host.setState(["test 1234 hello"], 0, 0);
    host.sendKeys("v");
    await waitFor(() => host.mode === "visual" && host.grid.cursorShape === "block");
    expect(host.isPlainNormal).toBe(false);
    expect(host.grid.cursorShape).toBe("block");
    const visualFrame = host.grid.version;
    host.sendKeys("w");
    await waitFor(() => host.grid.version > visualFrame);
    expect(stripAnsi(host.grid.render(false)[0])).toContain("test 1234 hello");
    host.sendKeys("<Esc>");
    await waitFor(() => host.mode === "normal");
    expect(host.isPlainNormal).toBe(true);

    // Real replace mode must be reported as such (distinct from Neovim's
    // cursor-obscured "replace" redraw hint, which must never flip the label).
    host.sendKeys("R");
    await waitFor(() => host.mode === "replace");
    host.sendKeys("<Esc>");
    await waitFor(() => host.mode === "normal");

    await host.setText("");
    await waitFor(() => latestText === "" && host.mode === "insert");
    expect(host.grid.cursorShape).toBe("vertical");
    expect(host.mode).toBe("insert");

    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
  expect(exitRequests).toBe(0);
});

test('Neovim\'s cursor-obscured "replace" hint never flips the insert-mode indicator', async () => {
  let latestText = "";
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: (state) => {
      latestText = state.lines.join("\n");
    },
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });
  const hints: string[] = [];
  const originalHandleRedraw = host.grid.handleRedraw.bind(host.grid);
  host.grid.handleRedraw = (events: unknown[]) => {
    for (const event of events as unknown[][]) {
      if (event?.[0] === "mode_change") hints.push(JSON.stringify(event[1]));
    }
    originalHandleRedraw(events);
  };

  try {
    await host.start(30, 3);
    await waitFor(() => host.mode === "insert");
    await host.setState(["hello"], 0, 5);
    await waitFor(() => latestText === "hello");

    // A float covering the cursor makes Neovim emit its cursor-obscured
    // `mode_change` ["replace", 3] hint even though the editor stays in insert
    // mode. The float is deferred so it lands after the return to insert.
    hints.length = 0;
    const openFloat =
      "vim.defer_fn(function() local b = vim.api.nvim_create_buf(false, true) vim.api.nvim_open_win(b, false, { relative = 'editor', row = 0, col = 0, width = 30, height = 3, style = 'minimal', zindex = 300 }) end, 100)";
    host.sendKeys(`<Esc>:lua ${openFloat}<CR>i`);
    await waitFor(() => hints.some((hint) => hint.includes("replace")));
    await Bun.sleep(100); // allow the state sync following the hint to land
    expect(host.mode).toBe("insert");

    host.sendKeys("\x1b\x1b");
    await waitFor(() => host.mode === "normal");
    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test("the editor bottom stays filled: no filler rows below the buffer end", async () => {
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: () => undefined,
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });
  // Rows below the buffer end are wasted prompt space and must never render
  // while there is content to fill them. The viewport normalization runs inside
  // Neovim before the redraw flush, so filler should never even reach the grid.
  // Filler renders blank, so discount the buffer's own empty last line.
  const fillerRows = () => {
    const rows = host.grid.render(false).map(stripAnsi);
    let dead = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].trim() === "") dead++;
      else break;
    }
    return dead - (host.editorState.lines.at(-1) === "" ? 1 : 0);
  };
  const makeLines = async (count: number): Promise<string[]> => {
    const lines: string[] = [];
    for (let i = 0; i < count; i++) lines.push(`L${i + 1} ${"word ".repeat(17)}`.trimEnd());
    lines.push(""); // empty cursor line, like a real prompt
    return lines;
  };
  // The editor resizes the grid to min(wrapped content height, viewport cap)
  // on every render; mirror that here.
  const syncBox = (cap = 15) => host.resize(80, Math.min(host.editorState.displayHeight, cap));

  try {
    await host.start(80, 12);
    await host.setState(await makeLines(40), 40, 0);
    await waitFor(() => fillerRows() === 0);

    // Window growth keeps the old view top and would expose filler rows.
    for (const height of [13, 14, 15]) {
      host.resize(80, height);
      await waitFor(() => fillerRows() === 0);
    }

    // Shrink then regrow.
    host.resize(80, 12);
    await waitFor(() => fillerRows() === 0);
    host.resize(80, 15);
    await waitFor(() => fillerRows() === 0);

    // zt pulls the cursor line to the window top: maximal filler below.
    host.sendKeys("<Esc>zt");
    await waitFor(() => fillerRows() === 0);

    // Scroll up, then back to the end.
    host.sendKeys("<Esc>5<C-u>G");
    await waitFor(() => fillerRows() === 0);

    // Shrinking the wrapped last line leaves filler with no WinScrolled event;
    // the state synchronization must re-pin the viewport.
    host.sendKeys("i");
    await Bun.sleep(100);
    host.sendKeys("tail text that is quite long and will definitely wrap around the window edge several times here ok");
    await waitFor(() => fillerRows() === 0);
    for (let i = 0; i < 14; i++) host.sendKeys("<C-w>");
    await waitFor(() => fillerRows() === 0);

    // Full buffer replacement with far fewer lines; the box shrinks with it.
    await host.setState(await makeLines(6), 6, 0);
    syncBox();
    await waitFor(() => fillerRows() === 0);

    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test("the prompt viewport never scrolls past the end of the buffer", async () => {
  let latestText = "";
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: (state) => {
      latestText = state.lines.join("\n");
    },
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });
  const renderedRows = () => host.grid.render(false).map((line) => stripAnsi(line).trimEnd());

  try {
    await host.start(20, 2);
    await host.setState(["one", "two", "three"], 2, 0);
    await waitFor(() => latestText === "one\ntwo\nthree" && renderedRows().join("|") === "two|three");

    host.resize(20, 3);
    await waitFor(() => host.grid.size.height === 3 && renderedRows().join("|") === "one|two|three");

    const version = host.grid.version;
    host.sendKeys("<Esc><C-E>");
    await waitFor(() => host.grid.version > version);
    await waitFor(() => renderedRows().join("|") === "one|two|three");

    expect(renderedRows()).toEqual(["one", "two", "three"]);
    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test("a window taller than the prompt shows the whole buffer above blank rows", async () => {
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--cmd", "set fillchars=eob:~,fold:-", "--embed"],
    onState: () => undefined,
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });
  const renderedRows = () => host.grid.render(false).map((line) => stripAnsi(line).trimEnd());

  try {
    await host.start(20, 5);
    await waitFor(() => renderedRows().join("|") === "||||");

    // Scroll into a long prompt, then delete down to fewer lines than the
    // window has rows: the remaining lines must scroll back into view.
    await host.setState(["one", "two", "three", "four", "five", "six", "seven", "eight"], 7, 0);
    await waitFor(() => renderedRows().join("|") === "four|five|six|seven|eight");
    host.sendKeys("<Esc>2Gzt");
    await waitFor(() => renderedRows().join("|") === "two|three|four|five|six");
    host.sendKeys("jdG");
    await waitFor(() => renderedRows().join("|") === "one|two|||");

    // Only the end-of-buffer marker changes; other user fillchars survive.
    await host.setText("");
    host.sendKeys("<C-r>=&l:fillchars<CR>");
    await waitFor(() => host.text.includes("fold:-"));
    // Changing the option later must not bring the marker back.
    host.sendKeys("<Esc>:set fillchars=eob:~<CR>o<C-r>=&g:fillchars<CR>");
    await waitFor(() => host.text.endsWith("\neob:~"));
    await waitFor(() => renderedRows().slice(2).join("|") === "||");

    // Blanking the marker must not redraw forever.
    await Bun.sleep(100);
    const version = host.grid.version;
    await Bun.sleep(100);
    expect(host.grid.version).toBe(version);

    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test("the prompt keeps window-local options set by Markdown FileType handlers", async () => {
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--cmd", "autocmd FileType markdown setlocal conceallevel=2", "--embed"],
    onState: () => undefined,
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });

  try {
    await host.start(40, 6);
    host.sendKeys("<C-r>=&filetype . ' ' . &l:conceallevel<CR>");
    await waitFor(() => host.text !== "");
    expect(host.text).toBe("markdown 2");
    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test("Markdown FileType handlers registered by lazy.nvim's VeryLazy event apply to the prompt", async () => {
  const errors: string[] = [];
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: () => undefined,
    onSubmit: () => undefined,
    onRequestExit: () => undefined,
    onError: (message) => errors.push(message),
    onExit: () => undefined,
    onRender: () => undefined,
  });

  try {
    await host.start(40, 6);
    // The handler reports from inside the prompt, since it runs asynchronously.
    host.sendKeys("<Esc>:autocmd FileType markdown setlocal spell | call setline(1, 'spell=' . &l:spell)<CR>");
    host.sendKeys(":doautocmd User VeryLazy<CR>");
    await waitFor(() => host.text === "spell=1");
    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test(":w, :q and :wq submit the prompt without leaving Neovim", async () => {
  const submitted: string[] = [];
  const errors: string[] = [];
  const messages: string[] = [];
  let exitRequests = 0;
  const host = new NeovimHost({
    cwd: process.cwd(),
    args: ["--clean", "--embed"],
    onState: () => undefined,
    // Mirrors NeovimEditor.submit(): read the prompt, then clear it.
    onSubmit: () => {
      submitted.push(host.text);
      void host.setText("");
    },
    onRequestExit: () => {
      exitRequests += 1;
    },
    onError: (message) => errors.push(message),
    onMessage: (text) => messages.push(text),
    onExit: () => undefined,
    onRender: () => undefined,
  });

  try {
    await host.start(40, 6);
    for (const command of ["w", "q", "wq"]) {
      await waitFor(() => host.mode === "insert");
      host.sendKeys(`prompt ${command}<Esc>`);
      await waitFor(() => host.text === `prompt ${command}` && host.mode === "normal");
      host.sendKeys(`:${command}<CR>`);
      await waitFor(() => submitted.at(-1) === `prompt ${command}` && host.text === "");
    }
    await waitFor(() => host.mode === "insert");
    expect(messages).toEqual([]);

    // A cancelled command line does not submit.
    host.sendKeys("draft<Esc>:w<Esc>");
    await waitFor(() => host.text === "draft" && host.mode === "normal");

    // Other buffers keep the regular command: :q closes the split.
    host.sendKeys(":new<CR>");
    await waitFor(() => !host.editorState.promptBufferActive);
    host.sendKeys(":q<CR>");
    await waitFor(() => host.editorState.promptBufferActive);

    expect(submitted).toEqual(["prompt w", "prompt q", "prompt wq"]);
    expect(host.text).toBe("draft");
    expect(exitRequests).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test.each(["qa", "q!"])(
  "Neovim :%s requests Pi exit instead of reporting an unexpected child exit",
  async (command) => {
    let exitRequests = 0;
    const childExits: boolean[] = [];
    const host = new NeovimHost({
      cwd: process.cwd(),
      args: ["--clean", "--embed"],
      onState: () => undefined,
      onSubmit: () => undefined,
      onRequestExit: () => {
        exitRequests += 1;
      },
      onError: () => undefined,
      onExit: (unexpected) => childExits.push(unexpected),
      onRender: () => undefined,
    });

    try {
      await host.start(40, 6);
      host.sendKeys(`<Esc>:${command}<CR>`);
      await waitFor(() => childExits.length === 1);

      expect(exitRequests).toBe(1);
      expect(childExits).toEqual([false]);
    } finally {
      await host.dispose();
    }
  },
);
