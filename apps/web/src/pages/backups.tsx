import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CircleCheck, CircleX, Download, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router";
import { toast } from "sonner";
import { api, call } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Confirm, duration, ErrorMessage, formatBytes, formatDate, PageHeader, timeAgo } from "@/lib/helpers";

export const BackupStatus = ({ status }: { status: "running" | "success" | "failed" }) =>
  status === "success" ? (
    <Badge variant="outline" className="gap-1 text-emerald-600 dark:text-emerald-400">
      <CircleCheck /> Success
    </Badge>
  ) : status === "failed" ? (
    <Badge variant="destructive" className="gap-1">
      <CircleX /> Failed
    </Badge>
  ) : (
    <Badge variant="outline" className="gap-1 text-amber-600 dark:text-amber-400">
      <Spinner className="size-3" /> Running
    </Badge>
  );

const ALL = "__all__";

export const BackupsPage = () => {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const plan = params.get("plan") ?? undefined;
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => call(api.plans.$get()) });
  const backups = useInfiniteQuery({
    queryKey: ["backups", plan],
    queryFn: ({ pageParam }) => call(api.backups.$get({ query: { plan, before: pageParam } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length === 50 ? last.at(-1)!.started_at : undefined),
    refetchInterval: (q) => (q.state.data?.pages.flat().some((b) => b.status === "running") ? 2000 : 15_000),
  });
  const rows = backups.data?.pages.flat();

  const remove = useMutation({
    mutationFn: (id: string) => call(api.backups[":id"].$delete({ param: { id } })),
    onSuccess: () => {
      toast.success("Backup deleted");
      queryClient.invalidateQueries({ queryKey: ["backups"] });
      queryClient.invalidateQueries({ queryKey: ["plans"] });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <>
      <PageHeader
        title="Backups"
        description="Every run, newest first. Download a zip to restore it."
        action={
          <Select value={plan ?? ALL} onValueChange={(v) => setParams(v === ALL ? {} : { plan: v })}>
            <SelectTrigger className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All plans</SelectItem>
              {plans.data?.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <ErrorMessage error={backups.error} />

      {!rows ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Archive />
            </EmptyMedia>
            <EmptyTitle>No backups yet</EmptyTitle>
            <EmptyDescription>Runs appear here once a plan runs on its schedule or with "Run now".</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Status</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead>Started</TableHead>
                <TableHead className="hidden md:table-cell">Duration</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead className="w-0" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((b) => (
                <TableRow key={b.id}>
                  <TableCell className="align-top">
                    <BackupStatus status={b.status} />
                  </TableCell>
                  <TableCell className="max-w-72 align-top whitespace-normal">
                    <p className="font-medium">{b.plan_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {b.trigger === "manual" ? "Run manually" : b.trigger === "import" ? "Imported from v1" : "Scheduled"} ·{" "}
                      {b.storage_name}
                    </p>
                    {b.error && <p className="mt-1 text-xs break-words text-destructive">{b.error}</p>}
                  </TableCell>
                  <TableCell className="align-top">
                    <p title={formatDate(b.started_at)}>{timeAgo(b.started_at)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(b.started_at)}</p>
                  </TableCell>
                  <TableCell className="hidden align-top md:table-cell">{duration(b.started_at, b.finished_at)}</TableCell>
                  <TableCell className="text-right align-top tabular-nums">{formatBytes(b.size)}</TableCell>
                  <TableCell className="align-top">
                    <div className="flex justify-end gap-1">
                      {b.status === "success" && (
                        <Button variant="ghost" size="icon-sm" asChild aria-label="Download">
                          <a href={`/rest/backups/${b.id}/download`} download>
                            <Download />
                          </a>
                        </Button>
                      )}
                      {b.status !== "running" && (
                        <Confirm
                          title="Delete this backup?"
                          description={
                            b.status === "success"
                              ? "The zip file is deleted from storage. This cannot be undone."
                              : "Removes this failed run from the history."
                          }
                          action="Delete"
                          onConfirm={() => remove.mutate(b.id)}
                        >
                          <Button variant="ghost" size="icon-sm" aria-label="Delete" className="text-muted-foreground hover:text-destructive">
                            <Trash2 />
                          </Button>
                        </Confirm>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {backups.hasNextPage && (
        <Button variant="outline" className="mt-4 w-full" disabled={backups.isFetchingNextPage} onClick={() => backups.fetchNextPage()}>
          {backups.isFetchingNextPage && <Spinner />} Load more
        </Button>
      )}
    </>
  );
};
