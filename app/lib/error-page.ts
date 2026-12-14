// What an error page may tell a visitor. Shared by the root, public-page and
// demo error boundaries. Safe for client code.
import { isRouteErrorResponse } from "react-router";

/**
 * The status, and the text of a thrown Response when it is a short plain
 * message we wrote ourselves ("The demo is busy. Try again in a minute.").
 * Anything else gets a generic line; a stack trace or raw error text never
 * reaches the page.
 */
export function errorMessage(error: unknown): { status: number; message: string } {
  if (isRouteErrorResponse(error)) {
    const text = typeof error.data === "string" ? error.data.trim() : "";
    const ours = text && text.length <= 200 && !/[<>]/.test(text) && text !== error.statusText && text !== "Not found";
    if (ours) return { status: error.status, message: text };
    if (error.status === 404) return { status: 404, message: "We couldn't find that page." };
    if (error.status < 500) return { status: error.status, message: "That request didn't work." };
    return { status: error.status, message: "Something went wrong on our side. Try again in a minute." };
  }
  return { status: 500, message: "Something went wrong on our side. Try again in a minute." };
}
