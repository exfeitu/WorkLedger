"use client";

import dynamic from "next/dynamic";
import { type ComponentProps } from "react";
import type { TimelineMode } from "@/lib/storage";
import { GearTimeline } from "./gear-timeline";

// 保留独立加载边界，三种时间轴只挂载当前选中的一种。
const LegacyDayTimeline = dynamic(() => import("./legacy-day-timeline").then(module => module.LegacyDayTimeline), {
  loading: () => <p role="status">正在加载经典版时间轴…</p>,
});

const AdaptiveDayTimeline = dynamic(() => import("./day-timeline").then(module => module.DayTimeline), {
  loading: () => <p role="status">正在加载分轨版时间轴…</p>,
});

type Props = ComponentProps<typeof GearTimeline> & {
  mode: TimelineMode;
};

export function TimelineSwitcher({ mode, ...props }: Props) {
  return (
    <div className="timeline-switcher">
      {mode === "classic" && (
        <div className="legacy-timeline">
          <LegacyDayTimeline
            events={props.events}
            todos={props.todos}
            onEventClick={props.onEventClick}
            onTodoClick={props.onTodoClick}
            linkedTodoTitles={Object.fromEntries((props.todos ?? []).map(todo => [todo.id, todo.title]))}
          />
        </div>
      )}
      {mode === "adaptive" && (
        <AdaptiveDayTimeline
          events={props.events}
          todos={props.todos}
          onEventClick={props.onEventClick}
          onTodoClick={props.onTodoClick}
        />
      )}
      {mode === "gear" && <GearTimeline {...props} />}
    </div>
  );
}
