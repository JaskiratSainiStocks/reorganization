import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { BootScreen } from "@/components/shell/BootScreen";

const TerminalApp = lazy(() => import("@/components/TerminalApp"));

const title = "DataCharts — NQ options, Greeks and orderflow terminal";
const description =
  "Live gamma exposure, Greeks, volatility and orderflow for NQ, ES, gold and Bitcoin, with backtesting and paper trading.";

// The home route ships no og:image, so serve-time hosting can inject the
// project's social preview (explicit og:image or latest screenshot).
export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <ClientOnly fallback={<BootScreen />}>
      <Suspense fallback={<BootScreen />}>
        <TerminalApp />
      </Suspense>
    </ClientOnly>
  );
}
