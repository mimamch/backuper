import { useInfiniteQuery } from "@tanstack/react-query";
import { ScrollText } from "lucide-react";
import { useSearchParams } from "react-router";
import { api, call } from "@/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ErrorMessage, formatDate, PageHeader, timeAgo } from "@/lib/helpers";

type Level = "info" | "warn" | "error";
const ALL = "__all__";

const LevelBadge = ({ level }: { level: Level }) =>
  level === "error" ? (
    <Badge variant="destructive">Error</Badge>
  ) : level === "warn" ? (
    <Badge variant="outline" className="text-amber-600 dark:text-amber-400">
      Warning
    </Badge>
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      Info
    </Badge>
  );

export const ActivityPage = () => {
  const [params, setParams] = useSearchParams();
  const level = (params.get("level") as Level | null) ?? undefined;
  const logs = useInfiniteQuery({
    queryKey: ["logs", level],
    queryFn: ({ pageParam }) => call(api.logs.$get({ query: { level, before: pageParam } })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.length === 100 ? last.at(-1)!.created_at : undefined),
    refetchInterval: 10_000,
  });
  const rows = logs.data?.pages.flat();

  return (
    <>
      <PageHeader
        title="Activity"
        description="What the server did and who changed what, newest first. Kept for 30 days."
        action={
          <Select value={level ?? ALL} onValueChange={(v) => setParams(v === ALL ? {} : { level: v })}>
            <SelectTrigger className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All levels</SelectItem>
              <SelectItem value="warn">Warnings &amp; errors</SelectItem>
              <SelectItem value="error">Errors only</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <ErrorMessage error={logs.error} />

      {!rows ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ScrollText />
            </EmptyMedia>
            <EmptyTitle>Nothing logged</EmptyTitle>
            <EmptyDescription>Backup runs, errors and changes appear here.</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Level</TableHead>
                <TableHead>Event</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="align-top">
                    <p title={formatDate(l.created_at)}>{timeAgo(l.created_at)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(l.created_at)}</p>
                  </TableCell>
                  <TableCell className="align-top">
                    <LevelBadge level={l.level} />
                  </TableCell>
                  <TableCell className="max-w-xl align-top whitespace-normal">
                    <p className="font-mono text-xs break-words whitespace-pre-wrap">{l.message}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {l.scope} · {l.actor ?? "system"}
                    </p>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {logs.hasNextPage && (
        <Button variant="outline" className="mt-4 w-full" disabled={logs.isFetchingNextPage} onClick={() => logs.fetchNextPage()}>
          {logs.isFetchingNextPage && <Spinner />} Load more
        </Button>
      )}
    </>
  );
};
