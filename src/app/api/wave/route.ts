import { NextResponse } from "next/server";
import { measureWave } from "@/lib/audio";
import { createClient } from "@/lib/supabase/server";

/** GET /api/wave?path=... answers with the shape of a stored sound, so the page can draw it without fetching the whole file. */
export async function GET(request: Request) {
  const path = new URL(request.url).searchParams.get("path");
  if (!path) return NextResponse.json({ error: "path required" }, { status: 400 });

  // Read as the signed-in person: the file rules decide whose sounds can be reached.
  const supabase = await createClient();
  const { data: sound } = await supabase.storage.from("choreosync").download(path);
  if (!sound) return NextResponse.json({ error: "Sound not found" }, { status: 404 });

  try {
    const wave = await measureWave(Buffer.from(await sound.arrayBuffer()));
    // A stored file never changes, a new cut gets a new name.
    return NextResponse.json(wave, { headers: { "Cache-Control": "private, max-age=31536000, immutable" } });
  } catch (error) {
    console.error("wave could not be measured:", error);
    return NextResponse.json({ error: "This sound could not be measured" }, { status: 422 }); // the page then does it itself
  }
}
