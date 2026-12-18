import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Database, Folder, History, Pencil, Play, PlugZap, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { toast } from "sonner";
import { api, call } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Confirm, ErrorMessage, formatBytes, formatDate, PageHeader, timeAgo } from "@/lib/helpers";
import { BackupStatus } from "@/pages/backups";

const listPlans = () => call(api.plans.$get());
type Plan = Awaited<ReturnType<typeof listPlans>>[number];
type PlanType = Plan["type"];

const TYPES: Record<PlanType, { label: string; icon: typeof Database }> = {
  postgresql: { label: "PostgreSQL", icon: Database },
  dir: { label: "Folder", icon: Folder },
};

const PRESETS = [
  { label: "Hourly", cron: "0 * * * *" },
  { label: "Daily 02:00", cron: "0 2 * * *" },
  { label: "Weekly (Sun 03:00)", cron: "0 3 * * 0" },
  { label: "Monthly (1st 03:00)", cron: "0 3 1 * *" },
];

/** The server's timezone: cron schedules run in it. Read from the cached status query. */
const useServerTimezone = () =>
  useQuery({ queryKey: ["status"], queryFn: () => call(api.status.$get()), select: (s) => s.timezone }).data;

const target = (p: Plan) => {
  const c = p.config as Record<string, string>;
  return p.type === "postgresql" ? `${c.username}@${c.host}:${c.port}/${c.database}` : c.path;
};

export const PlansPage = () => {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const plans = useQuery({
    queryKey: ["plans"],
    queryFn: listPlans,
    // poll fast only while something runs
    refetchInterval: (q) => (q.state.data?.some((p) => p.running) ? 2000 : 15_000),
  });
  const storages = useQuery({ queryKey: ["storages"], queryFn: () => call(api.storages.$get()) });
  const tz = useServerTimezone();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") === "active" || params.get("status") === "paused" ? params.get("status")! : "all";
  const shown = plans.data?.filter((p) => status === "all" || p.active === (status === "active"));
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["plans"] });
    queryClient.invalidateQueries({ queryKey: ["backups"] });
  };

  const run = useMutation({
    mutationFn: (id: string) => call(api.plans[":id"].run.$post({ param: { id } })),
    onSuccess: () => {
      toast.success("Backup started");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const toggle = useMutation({
    mutationFn: (p: Plan) => call(api.plans[":id"].active.$patch({ param: { id: p.id }, json: { active: !p.active } })),
    onSuccess: (r) => {
      toast.success(r.active ? "Plan resumed" : "Plan paused");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => call(api.plans[":id"].$delete({ param: { id } })),
    onSuccess: () => {
      toast.success("Plan deleted");
      refresh();
    },
    onError: (e) => toast.error(e.message),
  });

  const noStorage = storages.data?.length === 0;
  const add = (
    <Button onClick={() => setEditing("new")} disabled={!storages.data || noStorage}>
      <Plus /> Add plan
    </Button>
  );

  return (
    <>
      <PageHeader
        title="Plans"
        description="What to back up, when, and how many copies to keep."
        action={
          <div className="flex gap-2">
            <Select value={status} onValueChange={(v) => setParams(v === "all" ? {} : { status: v })}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
              </SelectContent>
            </Select>
            {add}
          </div>
        }
      />
      <ErrorMessage error={plans.error} />

      {!plans.data ? (
        <Skeleton className="h-44 rounded-xl" />
      ) : plans.data.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CalendarClock />
            </EmptyMedia>
            <EmptyTitle>No backup plans yet</EmptyTitle>
            <EmptyDescription>
              {noStorage
                ? "First add a storage (an S3-compatible bucket) for the backups to go to."
                : "Back up a PostgreSQL database or a folder on a schedule."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {noStorage ? (
              <Button asChild>
                <Link to="/storages">
                  <Plus /> Add storage
                </Link>
              </Button>
            ) : (
              add
            )}
          </EmptyContent>
        </Empty>
      ) : shown!.length === 0 ? (
        <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">
          No {status} plans.
        </p>
      ) : (
        <div className="grid gap-4">
          {shown!.map((p) => {
            const Icon = TYPES[p.type].icon;
            return (
              <Card key={p.id} className={p.active ? "" : "opacity-70"}>
                <CardHeader>
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <Icon className="size-4.5" />
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-medium">{p.name}</p>
                      <p className="truncate font-mono text-xs text-muted-foreground">{target(p)}</p>
                    </div>
                    <Switch
                      checked={p.active}
                      disabled={toggle.isPending}
                      onCheckedChange={() => toggle.mutate(p)}
                      aria-label={p.active ? "Pause plan" : "Resume plan"}
                    />
                  </div>
                </CardHeader>
                <CardContent className="grid gap-4 text-sm sm:grid-cols-3">
                  <div>
                    <p className="text-xs text-muted-foreground">Schedule</p>
                    <p className="mt-1 font-mono">{p.schedule}</p>
                    <p className="text-xs text-muted-foreground">
                      {p.active ? (p.nextRun ? `Next ${formatDate(p.nextRun, tz)}${tz ? ` ${tz}` : ""} (${timeAgo(p.nextRun)})` : "—") : "Paused"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Last backup</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {p.running ? (
                        <BackupStatus status="running" />
                      ) : p.lastBackup ? (
                        <>
                          <BackupStatus status={p.lastBackup.status} />
                          <span className="text-muted-foreground">{timeAgo(p.lastBackup.started_at)}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">Never ran</span>
                      )}
                    </div>
                    {!p.running && p.lastBackup?.error && (
                      <p className="mt-1 line-clamp-2 text-xs text-destructive" title={p.lastBackup.error}>
                        {p.lastBackup.error}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Stored in {p.storage_name}</p>
                    <p className="mt-1">
                      {p.stored.count} / {p.max_backups} copies · {formatBytes(p.stored.bytes)}
                    </p>
                  </div>
                </CardContent>
                <CardFooter className="flex-wrap gap-2">
                  <Badge variant="secondary">{TYPES[p.type].label}</Badge>
                  <span className="flex-1" />
                  <Button variant="outline" size="sm" disabled={p.running || run.isPending} onClick={() => run.mutate(p.id)}>
                    {p.running ? <Spinner /> : <Play />} {p.running ? "Running…" : "Run now"}
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link to={`/backups?plan=${p.id}`}>
                      <History /> History
                    </Link>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setEditing(p)}>
                    <Pencil /> Edit
                  </Button>
                  <Confirm
                    title={`Delete plan "${p.name}"?`}
                    description="Its schedule and backup history are removed. Files already in storage are kept."
                    action="Delete plan"
                    onConfirm={() => remove.mutate(p.id)}
                  >
                    <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive">
                      <Trash2 /> Delete
                    </Button>
                  </Confirm>
                </CardFooter>
              </Card>
            );
          })}
        </div>
      )}

      {editing && storages.data && (
        <PlanDialog plan={editing === "new" ? null : editing} storages={storages.data} onClose={() => setEditing(null)} />
      )}
    </>
  );
};

type Storage = { id: string; name: string };

const PlanDialog = ({ plan, storages, onClose }: { plan: Plan | null; storages: Storage[]; onClose: () => void }) => {
  const queryClient = useQueryClient();
  const saved = (plan?.config ?? {}) as Record<string, string | number>;
  const [type, setType] = useState<PlanType>(plan?.type ?? "postgresql");
  const [name, setName] = useState(plan?.name ?? "");
  const [schedule, setSchedule] = useState(plan?.schedule ?? "0 2 * * *");
  const tz = useServerTimezone();
  const [maxBackups, setMaxBackups] = useState(String(plan?.max_backups ?? 7));
  const [storageId, setStorageId] = useState(plan?.storage_id ?? storages[0]?.id ?? "");
  const [pg, setPg] = useState({
    host: String(saved.host ?? ""),
    port: String(saved.port ?? 5432),
    database: String(saved.database ?? ""),
    username: String(saved.username ?? "postgres"),
    password: "",
  });
  const [path, setPath] = useState(String(saved.path ?? ""));

  const typed = () =>
    type === "postgresql"
      ? { type, config: { ...pg, port: Number(pg.port) } }
      : { type, config: { path } };

  const test = useMutation({
    mutationFn: () => call(api.plans.test.$post({ json: { ...typed(), id: plan?.id } })),
    onSuccess: (r) => (r.ok ? toast.success(r.message) : toast.error(r.message)),
    onError: (e) => toast.error(e.message),
  });
  const save = useMutation({
    mutationFn: () => {
      const json = {
        ...typed(),
        name,
        schedule,
        max_backups: Number(maxBackups),
        storage_id: storageId,
        active: plan?.active ?? true,
      };
      return call(plan ? api.plans[":id"].$put({ param: { id: plan.id }, json }) : api.plans.$post({ json }));
    },
    onSuccess: () => {
      toast.success(plan ? "Plan updated" : "Plan created");
      queryClient.invalidateQueries({ queryKey: ["plans"] });
      onClose();
    },
  });

  const pgField = (key: keyof typeof pg, label: string, props: React.ComponentProps<typeof Input> = {}) => (
    <Field>
      <FieldLabel htmlFor={`pg-${key}`}>{label}</FieldLabel>
      <Input id={`pg-${key}`} value={pg[key]} onChange={(e) => setPg({ ...pg, [key]: e.target.value })} {...props} />
    </Field>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{plan ? "Edit plan" : "Add plan"}</DialogTitle>
          <DialogDescription>Each run is zipped and uploaded to the storage you pick.</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <FieldGroup>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="plan-name">Name</FieldLabel>
                <Input
                  id="plan-name"
                  required
                  autoFocus
                  pattern="[\w.\-]{1,64}"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="production-db"
                />
                <FieldDescription>Used in file names: letters, numbers, ., - or _.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>Type</FieldLabel>
                <Select value={type} onValueChange={(v) => setType(v as PlanType)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(TYPES).map(([id, t]) => (
                      <SelectItem key={id} value={id}>
                        <t.icon /> {t.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            {type === "postgresql" ? (
              <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-[1fr_7rem]">
                {pgField("host", "Host", { required: true, placeholder: "db.example.com" })}
                {pgField("port", "Port", { required: true, type: "number", min: 1, max: 65535 })}
                {pgField("database", "Database", { required: true, placeholder: "app" })}
                <div className="hidden sm:block" />
                {pgField("username", "Username", { required: true, autoComplete: "off" })}
                <div className="hidden sm:block" />
                {pgField("password", "Password", {
                  type: "password",
                  autoComplete: "new-password",
                  placeholder: plan?.type === "postgresql" ? "Leave blank to keep the saved password" : "",
                })}
              </div>
            ) : (
              <Field>
                <FieldLabel htmlFor="dir-path">Folder path</FieldLabel>
                <Input
                  id="dir-path"
                  required
                  className="font-mono"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder="/backup/uploads"
                />
                <FieldDescription>A path on the server. In Docker, mount the folder as a volume first.</FieldDescription>
              </Field>
            )}

            <Field>
              <FieldLabel htmlFor="plan-schedule">Schedule (cron)</FieldLabel>
              <Input
                id="plan-schedule"
                required
                className="font-mono"
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5">
                {PRESETS.map((p) => (
                  <Button
                    key={p.cron}
                    type="button"
                    size="xs"
                    variant={schedule === p.cron ? "secondary" : "outline"}
                    onClick={() => setSchedule(p.cron)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
              <FieldDescription>
                minute hour day-of-month month day-of-week. Times are in the server's timezone
                {tz ? <strong> {tz}</strong> : null}, set with the <code>TZ</code> environment variable.
              </FieldDescription>
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel>Storage</FieldLabel>
                <Select value={storageId} onValueChange={setStorageId}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {storages.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor="plan-max">Keep last</FieldLabel>
                <Input
                  id="plan-max"
                  type="number"
                  required
                  min={1}
                  max={1000}
                  value={maxBackups}
                  onChange={(e) => setMaxBackups(e.target.value)}
                />
                <FieldDescription>Older backups are deleted from storage.</FieldDescription>
              </Field>
            </div>

            <ErrorMessage error={save.error} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                {test.isPending ? <Spinner /> : <PlugZap />} Test connection
              </Button>
              <Button type="submit" className="flex-1" disabled={save.isPending || !storageId}>
                {save.isPending && <Spinner />} {plan ? "Save changes" : "Create plan"}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </DialogContent>
    </Dialog>
  );
};
