// Any URL no other route matches: the public 404 page, with status 404 and
// noindex, instead of React Router's bare "404 Not Found".
import type { MetaFunction } from "react-router";
import { data } from "react-router";
import { errorMeta, PublicErrorPage } from "./_index/not-found";

export const loader = () => data(null, { status: 404 });

export const meta: MetaFunction = () => errorMeta(404);

export default function NotFound() {
  return <PublicErrorPage status={404} message="The link may be old, or the address mistyped." />;
}
