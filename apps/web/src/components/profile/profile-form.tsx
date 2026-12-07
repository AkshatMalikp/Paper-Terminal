"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { saveThemeAction } from "@/app/actions/profile";
import { authClient } from "@/lib/auth-client";
import { THEMES, type ThemeId } from "@/lib/theme-options";

const MAX_FILE_BYTES = 1_000_000;
const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

interface ImageApiResponse {
  ok?: boolean;
  message?: string;
  version?: string;
}

async function readImageResponse(response: Response): Promise<ImageApiResponse> {
  if (!response.headers.get("content-type")?.includes("application/json")) {
    return {
      ok: false,
      message: `Picture request failed (HTTP ${response.status}). Check the server logs and confirm the database migration has been applied.`,
    };
  }
  try {
    const body: unknown = await response.json();
    return body && typeof body === "object" ? (body as ImageApiResponse) : { ok: false, message: "Invalid response from picture service." };
  } catch {
    return { ok: false, message: `Picture service returned invalid JSON (HTTP ${response.status}).` };
  }
}

function initials(name: string) {
  return name.trim().split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "?";
}

export function ProfileForm({
  name: initialName,
  email,
  image: initialImage,
  memberSince,
  theme: initialTheme,
}: {
  name: string;
  email: string;
  image: string | null;
  memberSince: string;
  theme: ThemeId;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(initialName);
  const [savedName, setSavedName] = useState(initialName);
  const [image, setImage] = useState(initialImage);
  const [theme, setTheme] = useState<ThemeId>(initialTheme);
  const [savedTheme, setSavedTheme] = useState<ThemeId>(initialTheme);
  const [preview, setPreview] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, startSaving] = useTransition();
  const [savingTheme, startSavingTheme] = useTransition();
  const [uploading, startUploading] = useTransition();

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  function saveName() {
    const clean = name.trim();
    if (!clean || clean.length > 80) {
      setMessage({ ok: false, text: "Name must be between 1 and 80 characters." });
      return;
    }
    startSaving(async () => {
      const { error } = await authClient.updateUser({ name: clean });
      if (error) {
        setMessage({ ok: false, text: error.message ?? "Could not update your name." });
        return;
      }
      setName(clean);
      setSavedName(clean);
      setMessage({ ok: true, text: "Name updated." });
      router.refresh();
    });
  }

  function saveSelectedTheme() {
    startSavingTheme(async () => {
      const result = await saveThemeAction(theme);
      setMessage({ ok: result.ok, text: result.message });
      if (!result.ok) return;
      setSavedTheme(theme);
      router.refresh();
    });
  }

  function selectFile(selected: File | undefined) {
    setMessage(null);
    if (!selected) return;
    if (!allowedTypes.includes(selected.type)) {
      setFile(null);
      setPreview(null);
      setMessage({ ok: false, text: "Choose a JPG, PNG, or WebP image." });
      return;
    }
    if (selected.size > MAX_FILE_BYTES) {
      setFile(null);
      setPreview(null);
      setMessage({ ok: false, text: "Image must be 1 MB or smaller." });
      return;
    }
    setFile(selected);
    setPreview(URL.createObjectURL(selected));
  }

  function uploadImage() {
    if (!file) return;
    startUploading(async () => {
      const form = new FormData();
      form.set("image", file);
      let response: Response;
      try {
        response = await fetch("/api/profile/image", { method: "POST", body: form });
      } catch (error) {
        setMessage({ ok: false, text: `Picture upload failed: ${error instanceof Error ? error.message : "network error"}.` });
        return;
      }
      const body = await readImageResponse(response);
      if (!response.ok || !body.ok || !body.version) {
        setMessage({ ok: false, text: body.message ?? "Could not upload your picture." });
        return;
      }
      const imageUrl = new URL("/api/profile/image", window.location.origin);
      imageUrl.searchParams.set("v", body.version);
      const { error } = await authClient.updateUser({ image: imageUrl.toString() });
      if (error) {
        setMessage({ ok: false, text: `Image uploaded, but profile update failed: ${error.message ?? "try again"}.` });
        return;
      }
      setImage(imageUrl.toString());
      setFile(null);
      setPreview(null);
      if (inputRef.current) inputRef.current.value = "";
      setMessage({ ok: true, text: "Profile picture updated." });
      router.refresh();
    });
  }

  function removeImage() {
    startUploading(async () => {
      let response: Response;
      try {
        response = await fetch("/api/profile/image", { method: "DELETE" });
      } catch (error) {
        setMessage({ ok: false, text: `Picture removal failed: ${error instanceof Error ? error.message : "network error"}.` });
        return;
      }
      const body = await readImageResponse(response);
      if (!response.ok || !body.ok) {
        setMessage({ ok: false, text: body.message ?? "Could not remove your picture." });
        return;
      }
      const { error } = await authClient.updateUser({ image: null });
      if (error) {
        setMessage({ ok: false, text: `Picture removed, but profile update failed: ${error.message ?? "try again"}.` });
        return;
      }
      setImage(null);
      setPreview(null);
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setMessage({ ok: true, text: "Profile picture removed." });
      router.refresh();
    });
  }

  return (
    <div className="glass space-y-6 rounded-2xl p-5 sm:p-7">
      <section className="flex flex-wrap items-center gap-5">
        <div className="glass flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-full text-2xl font-semibold text-white/80">
          {(preview || image) ? (
            // User-provided image URLs are stored on their account; native img supports them without remote config.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview ?? image ?? ""} alt={`${name || initialName}'s profile`} className="h-full w-full object-cover" />
          ) : initials(name || initialName)}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-white">{name || initialName}</h2>
          <p className="text-sm text-white/50">{email}</p>
          <p className="mt-1 text-xs text-white/35">
            Member since {new Date(memberSince).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })}
          </p>
        </div>
      </section>

      <section className="space-y-3 border-t border-white/10 pt-5">
        <h2 className="font-medium text-white">Profile picture</h2>
        <p className="text-xs text-white/45">Upload a JPG, PNG, or WebP image up to 1 MB.</p>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(event) => selectFile(event.currentTarget.files?.[0])}
          className="block w-full text-sm text-white/60 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-xs file:text-white hover:file:bg-white/15"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!file || uploading}
            onClick={uploadImage}
            className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
          >
            {uploading ? "Saving…" : "Save picture"}
          </button>
          {image && (
            <button type="button" disabled={uploading} onClick={removeImage} className="glass-input rounded-xl px-4 py-2 text-sm text-white/75 disabled:opacity-40">
              Remove picture
            </button>
          )}
        </div>
      </section>

      <section className="space-y-3 border-t border-white/10 pt-5">
        <div>
          <h2 className="font-medium text-white">Application theme</h2>
          <p className="mt-1 text-xs text-white/45">Saved to your account and applied wherever you sign in.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {THEMES.map((option) => (
            <button
              key={option.id}
              type="button"
              aria-pressed={theme === option.id}
              onClick={() => setTheme(option.id)}
              className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                theme === option.id ? "border-accent bg-white/[0.08]" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"
              }`}
            >
              <span className="flex h-10 w-14 shrink-0 overflow-hidden rounded-lg border border-white/15">
                {option.colors.map((color) => (
                  <span key={color} className="h-full flex-1" style={{ backgroundColor: color }} />
                ))}
              </span>
              <span>
                <span className="block text-sm font-medium text-white">{option.name}</span>
                <span className="block text-xs text-white/45">{option.description}</span>
              </span>
              {theme === option.id && <span className="ml-auto text-xs font-medium text-accent">Selected</span>}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={savingTheme || theme === savedTheme}
          onClick={saveSelectedTheme}
          className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
        >
          {savingTheme ? "Saving…" : "Save theme"}
        </button>
      </section>

      <section className="space-y-3 border-t border-white/10 pt-5">
        <h2 className="font-medium text-white">Profile details</h2>
        <label className="block max-w-xl text-xs text-white/50">
          Display name
          <input
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            className="glass-input mt-1.5 w-full rounded-xl px-3 py-2.5 text-sm text-white"
          />
        </label>
        <button type="button" disabled={saving || name.trim() === savedName} onClick={saveName} className="rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-black disabled:opacity-40">
          {saving ? "Saving…" : "Save name"}
        </button>
      </section>

      {message && <p role="status" className={`text-sm ${message.ok ? "text-emerald-300" : "text-rose-300"}`}>{message.text}</p>}
    </div>
  );
}
