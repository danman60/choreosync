"use client";

import { useState, useSyncExternalStore } from "react";
import { Copy, Plus } from "lucide-react";
import type { KeyRow } from "@/lib/api/kit/keys";
import theme from "@/components/editor-theme.module.css";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { createAccess, revokeAccess } from "./actions";

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
const touch = "min-h-11 sm:min-h-9 transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-700";

function CopyValue({ value, label }: { value: string; label: string }) {
  const [message, setMessage] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setMessage("Copied");
    } catch {
      setMessage("Select the text to copy it.");
    }
  }
  return (
    <div>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 select-all break-all text-sm">{value}</span>
        <Button variant="outline" size="sm" className={touch} onClick={copy} aria-label={`Copy ${label}`} disabled={!value}>
          <Copy aria-hidden /> {message === "Copied" ? message : "Copy"}
        </Button>
      </div>
      <span role="status" className={message === "Copied" ? "sr-only" : "text-sm text-gray-600"}>{message}</span>
    </div>
  );
}

export function Access({ account, initialKeys }: { account: string; initialKeys: KeyRow[] }) {
  const origin = useSyncExternalStore(() => () => {}, () => location.origin, () => "");
  const [keys, setKeys] = useState(initialKeys);
  const [dialog, setDialog] = useState<"create" | "shown" | KeyRow | null>(null);
  const [secret, setSecret] = useState("");
  const [name, setName] = useState("");
  const [write, setWrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  function close() {
    setDialog(null);
    setSecret("");
    setName("");
    setWrite(false);
    setError("");
  }

  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
    setStatus("");
    try {
      if (dialog === "create") {
        const made = await createAccess(account, name.trim(), write);
        if (!made) throw new Error();
        if ("error" in made) return setError(made.error);
        setKeys(rows => [made.row, ...rows]);
        setSecret(made.key);
        setDialog("shown");
      } else if (dialog && typeof dialog === "object") {
        if (!await revokeAccess(account, dialog.id)) throw new Error();
        setKeys(rows => rows.filter(row => row.id !== dialog.id));
        setStatus("Key taken back.");
        close();
      }
    } catch {
      setError("We could not confirm this change. Refresh to check your keys before trying again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card className="gap-3 p-4 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Your keys</h2>
          <Button className={touch} onClick={() => setDialog("create")}><Plus aria-hidden />Make a key</Button>
        </div>
        {keys.length === 0 && <p className="text-sm text-gray-600">No keys yet. Make one for each app you connect.</p>}
        <ul className="max-h-[32dvh] divide-y overflow-y-auto empty:hidden">
          {keys.map(row => (
            <li key={row.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0 space-y-1">
                <p className="break-words font-semibold">{row.name}</p>
                <p className="break-all">{row.key_start}… <span className="ml-1 inline-block">{row.scopes.includes("write") ? "May also change things" : "May only read"}</span></p>
                <p className="flex flex-wrap gap-x-4 text-gray-600">
                  <span>Made <time dateTime={row.made_at}>{date.format(new Date(row.made_at))}</time></span>
                  <span>{row.last_used_at ? <>Last used <time dateTime={row.last_used_at}>{date.format(new Date(row.last_used_at))}</time></> : "Never used"}</span>
                </p>
              </div>
              <Button variant="ghost" size="sm" className={`${touch} text-red-700`} onClick={() => setDialog(row)}>Take back</Button>
            </li>
          ))}
        </ul>
        <p role="status" className="text-sm empty:hidden">{status}</p>
      </Card>

      <Card className="gap-4 p-4 text-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-8">
          {["API", "MCP"].map(label => (
            <div key={label}>
              <h2 className="font-semibold">{label} address</h2>
              <CopyValue label={`${label} address`} value={origin && origin + (label === "API" ? "/api/v1" : "/api/mcp")} />
            </div>
          ))}
        </div>
        <div className="border-t pt-4">
          <h2 className="mb-2 text-base font-semibold">Connect Claude</h2>
          <ol className="list-decimal space-y-1 pl-5 text-gray-700">
            <li>In Claude, open Settings, then Connectors.</li>
            <li>Choose Add custom connector and paste the MCP address.</li>
            <li>Add the header <strong>Authorization</strong> with <strong>Bearer &lt;key&gt;</strong>. Replace &lt;key&gt; with your key.</li>
          </ol>
        </div>
      </Card>

      <Dialog open={!!dialog} onOpenChange={open => { if (!open && !busy) close(); }}>
        <DialogContent className={`${theme.workspace} max-h-[90dvh] overflow-y-auto text-gray-900`}>
          {dialog === "create" ? <>
            <DialogHeader>
              <DialogTitle>Make a key</DialogTitle>
              <DialogDescription>Choose what the connected app can do with your projects and songs.</DialogDescription>
            </DialogHeader>
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }}>
              <div className="space-y-2">
                <Label htmlFor="name">Key name</Label>
                <Input id="name" maxLength={80} value={name} onChange={e => setName(e.target.value)} required autoComplete="off" />
              </div>
              <fieldset className="text-sm">
                <legend className="font-medium">Permission</legend>
                {[false, true].map(change => (
                  <label className="flex min-h-11 items-center gap-2" key={String(change)}>
                    <input type="radio" name="scope" className="accent-violet-700" checked={write === change} onChange={() => setWrite(change)} />
                    {change ? "May also change things" : "May only read"}
                  </label>
                ))}
              </fieldset>
              <Button className={touch} disabled={!name.trim() || busy}>{busy ? "Making key…" : "Make key"}</Button>
            </form>
          </> : dialog === "shown" ? <>
            <DialogHeader>
              <DialogTitle>Copy your key now</DialogTitle>
              <DialogDescription>This is the only time you can see the whole key. Keep it private.</DialogDescription>
            </DialogHeader>
            <CopyValue label="key" value={secret} />
            <Button className={touch} onClick={close}>Done</Button>
          </> : dialog && <>
            <DialogHeader>
              <DialogTitle className="px-4 break-words sm:pl-0">Take back {dialog.name}?</DialogTitle>
              <DialogDescription>Apps will no longer be able to use this key. Download addresses already issued can still work for up to an hour.</DialogDescription>
            </DialogHeader>
            <div className="flex justify-end gap-2">
              <Button variant="outline" className={touch} disabled={busy} onClick={close}>Cancel</Button>
              <Button variant="destructive" className={touch} disabled={busy} onClick={save}>{busy ? "Taking back…" : "Take back"}</Button>
            </div>
          </>}
          {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
        </DialogContent>
      </Dialog>
    </>
  );
}
