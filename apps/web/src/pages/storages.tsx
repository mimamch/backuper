import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { HardDrive, Pencil, PlugZap, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api, call } from "@/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Confirm, ErrorMessage, PageHeader } from "@/lib/helpers";

const listStorages = () => call(api.storages.$get());
type Storage = Awaited<ReturnType<typeof listStorages>>[number];

export const StoragesPage = () => {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Storage | "new" | null>(null);
  const storages = useQuery({ queryKey: ["storages"], queryFn: listStorages });
  const remove = useMutation({
    mutationFn: (id: string) => call(api.storages[":id"].$delete({ param: { id } })),
    onSuccess: () => {
      toast.success("Storage removed");
      queryClient.invalidateQueries({ queryKey: ["storages"] });
    },
    onError: (e) => toast.error(e.message),
  });

  const add = (
    <Button onClick={() => setEditing("new")}>
      <Plus /> Add storage
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Storages"
        description="S3-compatible buckets backups are uploaded to: AWS S3, Cloudflare R2, MinIO, DigitalOcean Spaces, …"
        action={add}
      />
      <ErrorMessage error={storages.error} />

      {!storages.data ? (
        <Skeleton className="h-36 rounded-xl" />
      ) : storages.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HardDrive />
            </EmptyMedia>
            <EmptyTitle>No storage yet</EmptyTitle>
            <EmptyDescription>Add a bucket first; every plan uploads its backups to one.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{add}</EmptyContent>
        </Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {storages.data.map((s) => (
            <Card key={s.id}>
              <CardHeader>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <HardDrive className="size-4.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{s.name}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground">{s.endpoint || `AWS S3 (${s.region})`}</p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground">Bucket / folder</p>
                  <p className="truncate font-mono">
                    {s.bucket}/{s.prefix}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Used by</p>
                  <p>{s.plans === 1 ? "1 plan" : `${s.plans} plans`}</p>
                </div>
              </CardContent>
              <CardFooter className="gap-2">
                <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                  <Pencil /> Edit
                </Button>
                <Confirm
                  title={`Remove storage "${s.name}"?`}
                  description="Only the connection settings are removed; files in the bucket are not touched."
                  action="Remove"
                  onConfirm={() => remove.mutate(s.id)}
                >
                  <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground hover:text-destructive">
                    <Trash2 /> Remove
                  </Button>
                </Confirm>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      {editing && <StorageDialog storage={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
};

const StorageDialog = ({ storage, onClose }: { storage: Storage | null; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: storage?.name ?? "",
    endpoint: storage?.endpoint ?? "",
    region: storage?.region ?? "auto",
    bucket: storage?.bucket ?? "",
    prefix: storage?.prefix ?? "backuper/",
    access_key: storage?.access_key ?? "",
    secret_key: "",
  });

  const test = useMutation({
    mutationFn: () => call(api.storages.test.$post({ json: { ...form, id: storage?.id } })),
    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
    onError: (e) => toast.error(e.message),
  });
  const save = useMutation({
    mutationFn: () =>
      call(storage ? api.storages[":id"].$put({ param: { id: storage.id }, json: form }) : api.storages.$post({ json: form })),
    onSuccess: () => {
      toast.success(storage ? "Storage updated" : "Storage added");
      queryClient.invalidateQueries({ queryKey: ["storages"] });
      queryClient.invalidateQueries({ queryKey: ["plans"] });
      onClose();
    },
  });

  const field = (key: keyof typeof form, label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <Field>
      <FieldLabel htmlFor={`s3-${key}`}>{label}</FieldLabel>
      <Input id={`s3-${key}`} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...props} />
      {hint && <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{storage ? "Edit storage" : "Add storage"}</DialogTitle>
          <DialogDescription>The keys need permission to upload, download and delete objects.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FieldGroup>
            {field("name", "Name", { required: true, autoFocus: true, placeholder: "R2 backups" })}
            {field(
              "endpoint",
              "Endpoint",
              { type: "url", placeholder: "https://<account>.r2.cloudflarestorage.com" },
              "Leave empty for AWS S3.",
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("bucket", "Bucket", { required: true })}
              {field("region", "Region", { placeholder: "auto" })}
            </div>
            {field("prefix", "Folder", { placeholder: "backuper/" }, "Backups go under this path in the bucket.")}
            {field("access_key", "Access key ID", { required: true, autoComplete: "off" })}
            {field("secret_key", "Secret access key", {
              type: "password",
              required: !storage,
              autoComplete: "new-password",
              placeholder: storage ? "Leave blank to keep the saved key" : "",
            })}
            <ErrorMessage error={save.error} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? <Spinner /> : <PlugZap />} Test
              </Button>
              <Button type="submit" className="flex-1" disabled={save.isPending}>
                {save.isPending && <Spinner />} {storage ? "Save changes" : "Add storage"}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
};
