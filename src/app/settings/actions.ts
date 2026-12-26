"use server";

import { z } from "zod";
import { makeKey, takeKeyBack } from "@/lib/api/kit/keys";
import { settingsOwner } from "./owner";

export async function createAccess(account: string, name: string, write: boolean) {
  const owner = await settingsOwner();
  if (!owner || owner.userId !== account || typeof write !== "boolean" ||
      typeof name !== "string" || !name.trim() || name.trim().length > 80) return null;
  try {
    return await makeKey(owner.api, owner, name, write);
  } catch (error) {
    // Only this known, actionable refusal is safe to pass to the browser.
    if (error instanceof Error && error.message === "This studio has 10 working keys. Take one back first.") {
      return { error: error.message };
    }
    throw error;
  }
}

export async function revokeAccess(account: string, id: string) {
  const owner = await settingsOwner();
  if (!owner || owner.userId !== account || !z.uuid().safeParse(id).success) return false;
  await takeKeyBack(owner.api, owner.studioId, id);
  return true;
}
