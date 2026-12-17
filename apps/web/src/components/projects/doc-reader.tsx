"use client";

import type { NoteContent } from "@orbit/contracts";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import {
  EditorContent,
  NodeViewContent,
  type NodeViewProps,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditor,
} from "@tiptap/react";
import { common, createLowlight } from "lowlight";

import { asJsonContent, noteExtensions } from "@/lib/note-content";

import { MermaidDiagram } from "./mermaid-diagram";

const lowlight = createLowlight(common);

/** Code blocks as usual, except `mermaid` ones, which are drawn as diagrams. */
const ReaderCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView);
  },
}).configure({ lowlight, defaultLanguage: null });

function CodeBlockView({ node }: NodeViewProps) {
  if (node.attrs.language === "mermaid") {
    return (
      <NodeViewWrapper className="my-3">
        {/* Holds the source for the editor; without it, the source would show as text. */}
        <NodeViewContent<"code"> as="code" hidden />
        <MermaidDiagram code={node.textContent} />
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper as="pre">
      <NodeViewContent<"code"> as="code" />
    </NodeViewWrapper>
  );
}

function readerExtensions() {
  return [
    ...noteExtensions().filter((extension) => extension.name !== "codeBlock"),
    ReaderCodeBlock,
  ];
}

/**
 * A document (a note, or a README converted from Markdown) shown read-only, with the same
 * formatting as the notes editor and Mermaid code blocks drawn as diagrams. Remount it (with a
 * `key`) to show another document.
 */
export function DocReader({ content, label }: { content: NoteContent; label: string }) {
  const editor = useEditor({
    extensions: readerExtensions(),
    content: asJsonContent(content),
    editable: false,
    immediatelyRender: false,
    editorProps: { attributes: { "aria-label": label, class: "note-prose outline-none" } },
  });
  return <EditorContent editor={editor} />;
}
