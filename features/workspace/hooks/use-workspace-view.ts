"use client";

import { useMemo } from "react";
import type { AppData } from "@/hooks/use-app-data";
import { departmentOptions } from "@/lib/sample-data";
import { buildTodoTree, getFilterValues, getTodayFocus, isTodoActive, isTodoArchived } from "@/lib/utils";
import { buildSearchIndex, findSearchResults } from "@/lib/search-index";
import { collectFilterTags } from "@/lib/search-results";
import { BASE_TAGS } from "@/lib/constants";

type Inputs = Pick<AppData, "events" | "todos" | "memos" | "customTags"> & {
  departmentFilter: string; contactFilter: string; searchQuery: string;
};
export function useWorkspaceView({ events, todos, memos, customTags, departmentFilter, contactFilter, searchQuery }: Inputs) {
  const departmentChoices = useMemo(
    () => ["全部部门", ...Array.from(new Set([...departmentOptions, ...getFilterValues(todos, "department")]))],
    [todos],
  );
  const contactChoices = useMemo(() => ["全部联系人", ...getFilterValues(todos, "contactPerson")], [todos]);

  const filteredTodos = useMemo(() => {
    return todos.filter((todo) => {
      const matchDepartment = departmentFilter === "全部部门" || todo.department === departmentFilter;
      const matchContact = contactFilter === "全部联系人" || todo.contactPerson === contactFilter;
      return matchDepartment && matchContact;
    });
  }, [contactFilter, departmentFilter, todos]);

  // 待办列表只显示未完成的（未开始/进行中）；已完成/已取消进入归档区
  const activeTodos = useMemo(() => filteredTodos.filter(isTodoActive), [filteredTodos]);
  const archivedTodos = useMemo(() => filteredTodos.filter(isTodoArchived), [filteredTodos]);

  const todoTree = useMemo(() => buildTodoTree(activeTodos), [activeTodos]);
  const archivedTodoTree = useMemo(() => buildTodoTree(archivedTodos), [archivedTodos]);
  const todayFocus = useMemo(() => getTodayFocus(filteredTodos), [filteredTodos]);
  const todayRecords = useMemo(() => {
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, "0");
    const todayStr = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    return events.filter((event) => event.startTime.startsWith(todayStr));
  }, [events]);
  const linkedTodoTitles = useMemo(() => Object.fromEntries(todos.map((todo) => [todo.id, todo.title])), [todos]);
  const linkedEventTitles = useMemo(() => Object.fromEntries(events.map((event) => [event.id, event.title])), [events]);

  const allSearchItems = useMemo(() => buildSearchIndex(events, todos, memos), [events, todos, memos]);
  const searchResults = useMemo(() => findSearchResults(allSearchItems, searchQuery), [allSearchItems, searchQuery]);
  // 标签筛选的选项独立于搜索结果，否则关键词为空时下拉没有任何标签可选。
  const availableTags = useMemo(
    () => collectFilterTags([...events, ...todos, ...memos], [...BASE_TAGS, ...customTags]),
    [events, todos, memos, customTags],
  );

  return { departmentChoices, contactChoices, filteredTodos, activeTodos, archivedTodos, todoTree, archivedTodoTree, todayFocus, todayRecords, linkedTodoTitles, linkedEventTitles, allSearchItems, searchResults, availableTags };
}
