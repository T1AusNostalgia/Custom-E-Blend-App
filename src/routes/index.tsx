import { createFileRoute } from "@tanstack/react-router";
import { FlexApp } from "@/components/flex/FlexApp";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <FlexApp />;
}
