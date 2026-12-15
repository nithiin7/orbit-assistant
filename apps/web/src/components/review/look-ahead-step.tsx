import type { BriefingEventItem, WeeklyReview } from "@orbit/contracts";
import { AlarmClock, CalendarDays, CheckSquare, Gift, Receipt, TrendingUp } from "lucide-react";
import type { ReactNode } from "react";

import { formatMoney } from "@/lib/finance";
import { shortDay } from "@/lib/review";
import { localParts } from "@/utils/time-zones";

import { EmptyBox, More, ReviewCard, Unavailable } from "./review-parts";

/** Step three: what the next seven days hold. */
export function LookAheadStep({ review, timeZone }: { review: WeeklyReview; timeZone: string }) {
  const { events, tasks, reminders, payments, investments, people } = review.look_ahead;
  const upcomingReminders = reminders?.items.filter((r) => r.bucket !== "overdue") ?? [];

  return (
    <div className="grid gap-4 @3xl/review:grid-cols-2">
      <ReviewCard icon={CalendarDays} tone="blue" title="Calendar" count={events?.length}>
        {events === null ? (
          <Unavailable what="your calendar" />
        ) : events.length === 0 ? (
          <EmptyBox>A clear calendar this week.</EmptyBox>
        ) : (
          <ul className="space-y-2 text-sm">
            {events.map((event) => (
              <Row key={event.ref.key} title={event.title} when={eventWhen(event, timeZone)} />
            ))}
          </ul>
        )}
      </ReviewCard>

      <ReviewCard icon={CheckSquare} tone="green" title="Tasks due" count={tasks?.total}>
        {tasks === null ? (
          <Unavailable what="your tasks" />
        ) : tasks.items.length === 0 ? (
          <EmptyBox>No tasks due this week.</EmptyBox>
        ) : (
          <>
            <ul className="space-y-2 text-sm">
              {tasks.items.map((task) => (
                <Row
                  key={task.id}
                  title={task.title}
                  when={task.due_date ? shortDay(task.due_date) : ""}
                />
              ))}
            </ul>
            <More shown={tasks.items.length} total={tasks.total} />
          </>
        )}
      </ReviewCard>

      <ReviewCard icon={Gift} tone="rose" title="Birthdays and anniversaries" count={people?.total}>
        {people === null ? (
          <Unavailable what="people’s dates" />
        ) : people.items.length === 0 ? (
          <EmptyBox>No birthdays or anniversaries this week.</EmptyBox>
        ) : (
          <ul className="space-y-2 text-sm">
            {people.items.map((date) => (
              <Row
                key={date.ref.key}
                title={`${date.name}: ${date.label}${date.years ? ` (${date.years})` : ""}`}
                when={shortDay(date.on)}
              />
            ))}
          </ul>
        )}
      </ReviewCard>

      <ReviewCard
        icon={Receipt}
        tone="amber"
        title="Bills and SIPs"
        count={(payments?.items.length ?? 0) + (investments?.sips.length ?? 0)}
      >
        {payments === null && investments === null ? (
          <Unavailable what="your payments" />
        ) : (payments?.items.length ?? 0) + (investments?.sips.length ?? 0) === 0 ? (
          <EmptyBox>Nothing due this week.</EmptyBox>
        ) : (
          <ul className="space-y-2 text-sm">
            {payments?.items.map((payment) => (
              <Row
                key={payment.ref.key}
                title={payment.name}
                detail={`${payment.estimated ? "about " : ""}${formatMoney(payment.amount, payment.currency)}`}
                when={payment.status === "overdue" ? "Overdue" : shortDay(payment.due_date)}
              />
            ))}
            {investments?.sips.map((sip) => (
              <Row
                key={sip.ref.key}
                icon={<TrendingUp className="size-3.5 text-success" aria-hidden="true" />}
                title={`${sip.holding_name || "SIP"} SIP`}
                detail={formatMoney(sip.amount, sip.currency)}
                when={shortDay(sip.due_date)}
              />
            ))}
          </ul>
        )}
      </ReviewCard>

      <ReviewCard
        icon={AlarmClock}
        tone="orange"
        title="Reminders"
        count={upcomingReminders.length}
        className="@3xl/review:col-span-2"
      >
        {reminders === null ? (
          <Unavailable what="your reminders" />
        ) : upcomingReminders.length === 0 ? (
          <EmptyBox>No other reminders this week.</EmptyBox>
        ) : (
          <ul className="space-y-2 text-sm">
            {upcomingReminders.map((reminder) => {
              const at = localParts(new Date(reminder.at), timeZone);
              return (
                <Row
                  key={reminder.ref.key}
                  title={reminder.title}
                  when={`${shortDay(at.date)} ${at.time}`}
                />
              );
            })}
          </ul>
        )}
      </ReviewCard>
    </div>
  );
}

function eventWhen(event: BriefingEventItem, timeZone: string): string {
  if (event.all_day) return `${shortDay(event.local_start.slice(0, 10))}, all day`;
  const start = localParts(new Date(event.start_at), timeZone);
  return `${shortDay(start.date)} ${start.time}`;
}

function Row({
  title,
  when,
  detail,
  icon,
}: {
  title: string;
  when: string;
  detail?: string;
  icon?: ReactNode;
}) {
  return (
    <li className="flex items-baseline gap-3">
      <span className="w-28 shrink-0 text-xs text-muted-foreground tabular-nums">{when}</span>
      <span className="flex min-w-0 flex-1 items-center gap-1.5">
        {icon}
        <span className="truncate">{title}</span>
      </span>
      {detail ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{detail}</span>
      ) : null}
    </li>
  );
}
