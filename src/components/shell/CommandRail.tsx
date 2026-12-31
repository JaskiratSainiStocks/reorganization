import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { BrandMark } from "./BrandMark";

interface RailItem<Id extends string> {
  id: Id;
  label: string;
  icon: LucideIcon;
}

interface CommandRailProps<Id extends string> {
  items: RailItem<Id>[];
  activeId: Id;
  onSelect: (id: Id) => void;
  onHome: () => void;
}

/** Main navigation: a side rail on desktop, a thumb-reach dock on phones. */
export function CommandRail<Id extends string>({ items, activeId, onSelect, onHome }: CommandRailProps<Id>) {
  return (
    <aside className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface-0/90 backdrop-blur-xl lg:inset-y-0 lg:right-auto lg:w-[92px] lg:border-t-0 lg:border-r lg:bg-surface-0/60">
      <div className="flex h-full lg:flex-col">
        <a
          href="#live"
          onClick={(e) => {
            e.preventDefault();
            onHome();
          }}
          aria-label="DataCharts home"
          className="hidden h-[68px] shrink-0 items-center justify-center border-b border-border lg:flex"
        >
          <BrandMark className="h-9 w-9" />
        </a>
        <nav
          aria-label="Workspaces"
          className="flex flex-1 gap-1 overflow-x-auto px-2 py-1.5 lg:flex-col lg:overflow-y-auto lg:py-3"
        >
          {items.map(({ id, label, icon: Icon }) => {
            const active = id === activeId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelect(id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex min-w-[72px] shrink-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2.5 text-[11px] font-medium whitespace-nowrap transition-colors duration-200",
                  active ? "bg-surface-3 text-slate-50" : "text-slate-400 hover:bg-surface-2 hover:text-slate-100",
                  id === "settings" && "lg:mt-auto",
                )}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-5 -top-1.5 h-0.5 rounded-full bg-spectrum lg:inset-x-auto lg:inset-y-3 lg:-left-2 lg:h-auto lg:w-[3px]"
                  />
                )}
                <Icon className="h-5 w-5 transition-transform duration-300 group-hover:-translate-y-0.5" strokeWidth={1.6} />
                {label}
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
