import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { CollapsibleTrigger } from '@/components/ui/collapsible';

/** The line that opens and closes a `Collapsible`. */
export function DisclosureTrigger({ children }: { children: ReactNode }) {
  return (
    <CollapsibleTrigger className="group flex min-h-8 cursor-pointer items-center gap-1.5 rounded-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:min-h-11">
      <ChevronDown
        size={17}
        aria-hidden="true"
        className="-rotate-90 text-muted-foreground transition-transform group-data-[state=open]:rotate-0"
      />
      {children}
    </CollapsibleTrigger>
  );
}
