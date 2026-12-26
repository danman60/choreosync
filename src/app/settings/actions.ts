"use server";

import { z } from "zod";
import { api } from "@/lib/api/config";
import { makeKey, takeKeyBack } from "@/lib/api/kit/keys";
import { settingsOwner } from "./owner";

export async function createAccess(account: string, name: string, write: boolean) {
  const owner = await settingsOwner();
  if (!owner || owner.userId !== account || typeof write !== "boolean" ||
      typeof name !== "string" || !name.trim() || name.trim().length > 80) return null;
  return makeKey(api, owner, name, write);
}

export async function revokeAccess(account: string, id: string) {
  const owner = await settingsOwner();
  if (!owner || owner.userId !== account || !z.uuid().safeParse(id).success) return false;
  await takeKeyBack(api, owner.studioId, id);
  return true;
}
