import type { Metadata } from "next";
import { AssistantChat } from "@/features/assistant/components/AssistantChat";

export const metadata: Metadata = {
  title: "AI Assistant — Dailius",
  description: "Ask about your weekly plan or review a proposed schedule change.",
};

export default function AssistantPage() {
  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-10 sm:px-8 lg:px-12">
      <h1 className="text-2xl font-semibold text-navy">AI Assistant</h1>
      <p className="mt-1 text-sm text-gray-500">Ask about your weekly plan or request a schedule change.</p>

      <div className="mt-8">
        <AssistantChat />
      </div>
    </div>
  );
}
