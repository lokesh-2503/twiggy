"use client";

import { useState } from "react";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export default function GeniePage() {
  const [token, setToken] = useState("");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState("peanuts");
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [cart, setCart] = useState<{ items: any[]; subtotal: number }>({
    items: [],
    subtotal: 0,
  });
  const [orderStatus, setOrderStatus] = useState<string>("IDLE");

  async function createTestSession() {
    const API_BASE_URL =
      process.env.NEXT_PUBLIC_API_BASE_URL ||
      "https://twiggy-api-8ef4.onrender.com";
    const res = await fetch(`${API_BASE_URL}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        diet,
        allergens: allergens
          .split(",")
          .map((a) => a.trim())
          .filter(Boolean),
        city: "Hyderabad",
        budget: 500,
      }),
    });
    const data = await res.json();
    setToken(data.token);
    setOrderStatus("READY");
  }

  async function refreshCart() {
    if (!token) return;
    try {
      const payload = JSON.parse(atob(token.split(".")[1]));
      const res = await fetch("http://localhost:4001/internal/view_cart", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-User-Id": payload.sub,
        },
        body: "{}",
      });
      if (res.ok) setCart(await res.json());
    } catch {
      // ignore parse errors
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || !token || isLoading) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: input.trim(),
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: nextMessages, token }),
      });

      if (!res.ok) {
        const errText = await res.text();
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            content: `Error (${res.status}): ${errText}`,
          },
        ]);
        return;
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      const assistantId = crypto.randomUUID();
      setMessages((prev) => [
        ...prev,
        { id: assistantId, role: "assistant", content: "" },
      ]);

      if (reader) {
        let fullText = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fullText += decoder.decode(value, { stream: true });
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, content: fullText } : m
            )
          );
        }
      }
      await refreshCart();
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          content: `Request failed: ${err?.message || err}`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 p-4 grid grid-cols-1 lg:grid-cols-4 gap-4">
      {/* Left + Center: Chat Panel */}
      <div className="lg:col-span-3 flex flex-col border border-zinc-800 rounded-xl bg-zinc-900 overflow-hidden h-[92vh]">
        <header className="p-4 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">Twiggy Genie</h1>
            <p className="text-xs text-zinc-400">
              MCP-powered food ordering with code-level guardrails
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <select
              value={diet}
              onChange={(e) => setDiet(e.target.value)}
              className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1"
            >
              <option value="veg">Veg</option>
              <option value="jain">Jain</option>
              <option value="eggetarian">Eggetarian</option>
              <option value="nonveg">Non-Veg</option>
            </select>
            <input
              value={allergens}
              onChange={(e) => setAllergens(e.target.value)}
              placeholder="allergens (csv)"
              className="bg-zinc-800 border border-zinc-700 rounded px-2 py-1 w-32"
            />
            <button
              onClick={createTestSession}
              className="bg-orange-500 hover:bg-orange-600 text-white font-medium px-3 py-1 rounded"
            >
              {token ? "New Session" : "Start Session"}
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && (
            <div className="text-zinc-500 text-sm text-center mt-12">
              {token
                ? 'Session active. Try: "Order me a spicy veg dinner in Hyderabad under ₹500"'
                : "Click Start Session to generate a Bearer token and start ordering."}
            </div>
          )}

          {messages.map((m) => (
            <div
              key={m.id}
              className={`p-3 rounded-lg max-w-[85%] text-sm whitespace-pre-wrap ${
                m.role === "user"
                  ? "ml-auto bg-orange-600 text-white"
                  : "bg-zinc-800 text-zinc-100"
              }`}
            >
              <div>{m.content}</div>
            </div>
          ))}
        </div>

        <form
          onSubmit={handleSend}
          className="p-3 border-t border-zinc-800 flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={!token || isLoading}
            placeholder={
              token
                ? "Ask Genie to find food or edit your cart..."
                : "Start a session first"
            }
            className="flex-1 bg-zinc-800 border border-zinc-700 rounded-lg px-3 py-2 text-sm outline-none focus:border-orange-500"
          />
          <button
            type="submit"
            disabled={!token || isLoading}
            className="bg-orange-500 hover:bg-orange-600 disabled:opacity-40 text-white text-sm font-medium px-4 py-2 rounded-lg"
          >
            {isLoading ? "Thinking..." : "Send"}
          </button>
        </form>
      </div>

      {/* Right Sidebar: Live Cart & Order Status */}
      <div className="flex flex-col gap-4">
        <div className="border border-zinc-800 rounded-xl bg-zinc-900 p-4">
          <div className="flex items-center justify-between mb-2">
            <h2 className="font-semibold text-sm">Order Status</h2>
            <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-orange-400 border border-zinc-700">
              {orderStatus}
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Session: {token ? "Authenticated (Bearer JWT)" : "Not started"}
          </p>
        </div>

        <div className="border border-zinc-800 rounded-xl bg-zinc-900 p-4 flex-1">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-semibold text-sm">Live Cart</h2>
            <button
              onClick={refreshCart}
              className="text-xs text-orange-400 hover:underline"
            >
              Refresh
            </button>
          </div>
          {cart.items.length === 0 ? (
            <p className="text-xs text-zinc-500">Your cart is empty.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {cart.items.map((item) => (
                <li
                  key={item.dish_id}
                  className="flex justify-between border-b border-zinc-800 pb-1"
                >
                  <span>
                    {item.quantity}x {item.name}
                  </span>
                  <span>₹{item.line_total}</span>
                </li>
              ))}
              <li className="flex justify-between font-semibold pt-2 text-sm">
                <span>Subtotal</span>
                <span>₹{cart.subtotal}</span>
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}