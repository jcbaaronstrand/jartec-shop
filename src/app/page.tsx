import InstallPrompt from "@/components/InstallPrompt";
import TrackerApp from "@/components/tracker/TrackerApp";
import "./tracker.css";

export default function Home() {
  return (
    <>
      <TrackerApp />
      <InstallPrompt />
    </>
  );
}
