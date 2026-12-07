"use client";

import { useRef } from "react";
import { prepareGeneration, type GenerationRequest } from "../services/prepareGeneration";
import { generatePlan } from "../services/generatePlan";
import type { GeneratePlanResult } from "../types";
import type { TimeChoices } from "../services/scheduleTimes";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function storageKey(request: GenerationRequest) {
  return `dailius:pending-generation:${request.userId}:${request.week}`;
}

function readPending(key: string): Pick<GenerationRequest, "id" | "basePlanId"> | null {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.id === "string" && uuid.test(value.id) &&
        (value.basePlanId === null || (typeof value.basePlanId === "string" && uuid.test(value.basePlanId)))) {
      return { id: value.id, basePlanId: value.basePlanId };
    }
  } catch {
    // An incomplete record is not a request.
  }
  return null;
}

async function recoverOrPrepare(): Promise<GenerationRequest> {
  // Use the server's authenticated user and planning week to select the receipt.
  const fresh = await prepareGeneration();
  const key = storageKey(fresh);
  const saved = readPending(key);
  if (saved) return { ...fresh, ...saved };
  sessionStorage.setItem(key, JSON.stringify({ id: fresh.id, basePlanId: fresh.basePlanId }));
  return fresh;
}

export function usePlanGeneration() {
  const pending = useRef<Promise<GenerationRequest> | null>(null);
  return async (choices: TimeChoices): Promise<GeneratePlanResult> => {
    pending.current ??= recoverOrPrepare();
    let request: GenerationRequest;
    try {
      request = await pending.current;
    } catch {
      pending.current = null;
      return { ok: false, message: "Could not prepare or save the generation request in this tab. Please try again." };
    }
    try {
      const result = await generatePlan(choices, request);
      if (result.ok || result.staleRequest) {
        const key = storageKey(request);
        if (readPending(key)?.id === request.id) sessionStorage.removeItem(key);
        pending.current = null;
      }
      return result;
    } catch {
      return { ok: false, message: "No generation result was received. Retry to check this request." };
    }
  };
}
