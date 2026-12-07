import { schema } from "@paper/db";
import { eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";

const MAX_IMAGE_BYTES = 1_000_000;
const mimeSignatures: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
};

async function currentUser(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  return session?.user ?? null;
}

function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  return origin !== null && origin === new URL(req.url).origin;
}

export async function GET(req: Request) {
  const user = await currentUser(req);
  if (!user) return Response.json({ message: "Sign in to view your profile picture." }, { status: 401 });
  const [picture] = await db.select().from(schema.profileImages).where(eq(schema.profileImages.userId, user.id)).limit(1);
  if (!picture) return new Response(null, { status: 404 });
  return new Response(Buffer.from(picture.data, "base64"), {
    headers: {
      "Content-Type": picture.mimeType,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ ok: false, message: "Invalid request origin." }, { status: 403 });
  const user = await currentUser(req);
  if (!user) return Response.json({ ok: false, message: "Sign in to change your profile picture." }, { status: 401 });
  const form = await req.formData();
  const image = form.get("image");
  if (!(image instanceof File)) return Response.json({ ok: false, message: "Choose an image to upload." }, { status: 400 });
  if (!mimeSignatures[image.type] || image.size > MAX_IMAGE_BYTES) {
    return Response.json({ ok: false, message: "Choose a JPG, PNG, or WebP image up to 1 MB." }, { status: 400 });
  }
  const bytes = new Uint8Array(await image.arrayBuffer());
  if (!mimeSignatures[image.type]!(bytes)) {
    return Response.json({ ok: false, message: "The image contents do not match its file type." }, { status: 400 });
  }
  const [picture] = await db
    .insert(schema.profileImages)
    .values({ userId: user.id, mimeType: image.type, data: Buffer.from(bytes).toString("base64"), updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.profileImages.userId,
      set: { mimeType: image.type, data: Buffer.from(bytes).toString("base64"), updatedAt: new Date() },
    })
    .returning({ updatedAt: schema.profileImages.updatedAt });
  return Response.json({ ok: true, version: picture!.updatedAt.getTime().toString() });
}

export async function DELETE(req: Request) {
  if (!sameOrigin(req)) return Response.json({ ok: false, message: "Invalid request origin." }, { status: 403 });
  const user = await currentUser(req);
  if (!user) return Response.json({ ok: false, message: "Sign in to change your profile picture." }, { status: 401 });
  await db.delete(schema.profileImages).where(eq(schema.profileImages.userId, user.id));
  return Response.json({ ok: true });
}
