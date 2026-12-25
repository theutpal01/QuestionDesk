import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';

/** How an integration stands, each fact with its name. */
export function IntegrationStatus({
  items,
}: {
  items: Array<{ label: string; value: ReactNode }>;
}) {
  return (
    <Card className="py-4">
      <dl className="flex flex-wrap gap-x-10 gap-y-4 px-5">
        {items.map((item) => (
          <div key={item.label} className="grid content-start gap-1">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="text-[15px]">{item.value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
