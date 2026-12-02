// Any S3-compatible bucket (AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, …).
import type { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import type { DB } from "./db/index.ts";

export type Storage = Pick<DB["storages"], "endpoint" | "region" | "bucket" | "access_key" | "secret_key" | "prefix">;

const client = (s: Storage) =>
  new S3Client({
    region: s.region || "auto",
    endpoint: s.endpoint || undefined,
    // MinIO and most self-hosted S3s only do path-style; AWS itself prefers virtual-hosted
    forcePathStyle: Boolean(s.endpoint),
    credentials: { accessKeyId: s.access_key, secretAccessKey: s.secret_key },
  });

/** Multipart upload straight from a stream, so a backup never has to fit in memory. */
export const startUpload = (s: Storage, key: string, body: Readable) =>
  new Upload({ client: client(s), params: { Bucket: s.bucket, Key: key, Body: body, ContentType: "application/zip" } });

export const deleteObject = async (s: Storage, key: string) => {
  await client(s).send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key }));
};

export const downloadObject = async (s: Storage, key: string) => {
  const res = await client(s).send(new GetObjectCommand({ Bucket: s.bucket, Key: key }));
  if (!res.Body) throw new Error("Empty response from storage");
  return { body: res.Body.transformToWebStream(), size: res.ContentLength };
};

/** Writes and deletes a tiny object: exactly the permissions a backup needs. Throws with the reason. */
export const testStorage = async (s: Storage) => {
  const c = client(s);
  const key = `${s.prefix}.backuper-test`;
  await c.send(new PutObjectCommand({ Bucket: s.bucket, Key: key, Body: "ok" }));
  await c.send(new DeleteObjectCommand({ Bucket: s.bucket, Key: key }));
};
