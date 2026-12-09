import type { ReactNode } from "react";

/** One block of the thread details card, laid out like the fork's design canvas. */
export function MockBlock({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-thread-details-scrolls
      className="border-mk-rule font-mk text-mk-12 leading-[normal] text-mk-fg [section:not(:has(>div:last-child:empty))~&]:border-t"
    >
      {/* The block header control, when on, replaces this title. */}
      <h3
        data-mk-heading
        className="px-3.5 pt-3 text-mk-11 font-medium tracking-mk text-mk-muted uppercase select-none"
      >
        {title}
      </h3>
      <div className="flex flex-col gap-3 px-3.5 pt-2.5 pb-4">{children}</div>
    </section>
  );
}

/** "128.4k", "1.82M": one decimal, as the canvas writes token counts. */
export function formatMockTokens(value: number, locale: string | undefined): string {
  const format = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  if (value < 1_000) return format.format(Math.round(value));
  return value < 999_950
    ? `${format.format(value / 1_000)}k`
    : `${format.format(value / 1_000_000)}M`;
}
