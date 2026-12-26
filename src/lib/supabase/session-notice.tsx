import { headers } from "next/headers";
import { NO_CONNECTION } from "@/lib/utils";

// Never infer a signed-in user from a header. Each page still verifies the
// session itself before it can read any private data.
export async function sessionNotice() {
  if ((await headers()).get("x-choreosync-auth-unavailable") !== "1") return null;
  return <main className="mx-auto max-w-md p-8"><p role="alert">{NO_CONNECTION}</p></main>;
}
