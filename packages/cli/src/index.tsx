import {
  createCliRenderer,
  TextAttributes,
  type TextareaRenderable,
} from "@opentui/core";
import { createRoot } from "@opentui/react";
import { useRef, useState } from "react";
import { Header } from "./components/Header.tsx";
import { StatusBar } from "./components/StatusBar.tsx";

interface Message {
  id: string;
  text: string;
}

function App() {
  const textareaRef = useRef<TextareaRenderable>(null);
  const [messages, setMessages] = useState<Message[]>([]);

  const handleSubmit = () => {
    const value = textareaRef.current?.plainText.trim();
    if (!value) return;
    setMessages((prev) => [...prev, { id: crypto.randomUUID(), text: value }]);
    textareaRef.current?.setText("");
  };

  return (
    <box flexDirection="column" width="100%" height="100%">
      <Header />
      <box flexGrow={1} flexDirection="column" paddingX={1} paddingY={1}>
        {messages.length === 0 ? (
          <text attributes={TextAttributes.DIM}>Ready.</text>
        ) : (
          messages.map((msg) => (
            <text key={msg.id} fg="#e5e7eb">
              {`> ${msg.text}`}
            </text>
          ))
        )}
      </box>
      <box
        width="100%"
        border
        borderStyle="single"
        borderColor="#3b82f6"
        paddingX={1}
      >
        <textarea
          ref={textareaRef}
          width="100%"
          height={4}
          focused
          placeholder="Ask Fujin Code..."
          placeholderColor="#6b7280"
          textColor="#f9fafb"
          cursorColor="#60a5fa"
          keyBindings={[
            { name: "return", action: "submit" },
            { name: "return", shift: true, action: "newline" },
          ]}
          onSubmit={handleSubmit}
        />
      </box>
      <StatusBar />
    </box>
  );
}

const renderer = await createCliRenderer();
createRoot(renderer).render(<App />);
