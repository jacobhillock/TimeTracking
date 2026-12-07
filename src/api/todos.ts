import {
  addRecord,
  fromTodoRecord,
  deleteRecord,
  getAll as getAllRecords,
  getAllByIndex,
  getByKey,
  putRecord,
  toTodoRecord,
  TODO_INDEX_COMPLETED,
  TODO_INDEX_COMPLETED_DATE,
  TODO_COMPLETED_FALSE,
  TODO_STORE_NAME,
} from "../services/db";
import type { TodoRecord } from "../services/db";
import type { Todo } from "../services/types";
import { publishChange } from "./browser";

export const getAll = getAllTodos;
export const toggleCompletion = toggleTodoCompletion;
export const remove = deleteTodo;

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function getAllTodos(dateKey: string): Promise<Todo[]> {
  const filterTodosForDate = (storedTodos: TodoRecord[]): Todo[] => {
    const mergedTodos = new Map<number, Todo>();

    for (const todo of storedTodos) {
      const publicTodo = fromTodoRecord(todo);
      mergedTodos.set(publicTodo.id, publicTodo);
    }

    return Array.from(mergedTodos.values()).filter((todo) => {
      return !todo.completed || todo.completedDate === dateKey;
    });
  };

  try {
    const [activeTodos, completedTodayTodos] = await Promise.all([
      getAllByIndex(TODO_STORE_NAME, TODO_INDEX_COMPLETED, TODO_COMPLETED_FALSE),
      getAllByIndex(TODO_STORE_NAME, TODO_INDEX_COMPLETED_DATE, dateKey),
    ]);
    return filterTodosForDate([...activeTodos, ...completedTodayTodos]);
  } catch (error) {
    console.error("Failed to get all todos:", error);
    try {
      return filterTodosForDate(await getAllRecords(TODO_STORE_NAME));
    } catch (fallbackError) {
      console.error("Failed to read todos using fallback:", fallbackError);
      return [];
    }
  }
}

async function addTodo(
  description: string,
  client?: string,
  ticket?: string,
  createdDate?: string,
): Promise<Todo | null> {
  try {
    const id = Date.now();
    const dateStr = createdDate || formatLocalDate(new Date());
    const todo: Todo = {
      id,
      description,
      client: client || undefined,
      ticket: ticket || undefined,
      completed: false,
      createdDate: dateStr,
    };

    await addRecord(TODO_STORE_NAME, toTodoRecord(todo), id);
    publishChange("todos");
    return todo;
  } catch (error) {
    console.error("Failed to add todo:", error);
    return null;
  }
}

export async function toggleTodoCompletion(id: number): Promise<boolean> {
  try {
    const storedTodo = await getByKey(TODO_STORE_NAME, id);

    if (!storedTodo) {
      console.error("Todo not found:", id);
      return false;
    }

    const todo = fromTodoRecord(storedTodo);
    const updatedTodo: Todo = {
      ...todo,
      completed: !todo.completed,
      completedDate: !todo.completed ? formatLocalDate(new Date()) : undefined,
    };

    await putRecord(TODO_STORE_NAME, toTodoRecord(updatedTodo), id);
    publishChange("todos");
    return true;
  } catch (error) {
    console.error("Failed to toggle todo completion:", error);
    return false;
  }
}

export async function deleteTodo(id: number): Promise<boolean> {
  try {
    await deleteRecord(TODO_STORE_NAME, id);
    publishChange("todos");
    return true;
  } catch (error) {
    console.error("Failed to delete todo:", error);
    return false;
  }
}

async function updateTodo(
  id: number,
  description: string,
  client?: string,
  ticket?: string,
): Promise<boolean> {
  try {
    const storedTodo = await getByKey(TODO_STORE_NAME, id);

    if (!storedTodo) {
      console.error("Todo not found:", id);
      return false;
    }

    const todo = fromTodoRecord(storedTodo);
    const updatedTodo: Todo = {
      ...todo,
      description,
      client,
      ticket,
    };

    await putRecord(TODO_STORE_NAME, toTodoRecord(updatedTodo), id);
    publishChange("todos");
    return true;
  } catch (error) {
    console.error("Failed to update todo:", error);
    return false;
  }
}

export async function upsert(
  todo: Omit<Todo, "id"> & { id?: number },
): Promise<Todo | boolean | null> {
  if (todo.id !== undefined) {
    return updateTodo(todo.id, todo.description, todo.client, todo.ticket);
  }
  return addTodo(todo.description, todo.client, todo.ticket, todo.createdDate);
}
