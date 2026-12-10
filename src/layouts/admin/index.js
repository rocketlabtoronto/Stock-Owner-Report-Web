import { useCallback, useEffect, useState } from "react";
import LoginForm from "./LoginForm";
import UsersPanel from "./UsersPanel";

// The admin session token lives only in this component's state: a refresh or a closed tab
// signs the administrator out, and nothing is written to localStorage or sessionStorage.
export default function AdminPage() {
  const [token, setToken] = useState(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex, nofollow";
    document.head.appendChild(robots);
    return () => robots.remove();
  }, []);

  const handleExpired = useCallback((message) => {
    setToken(null);
    setNotice(message || "Your admin session expired. Sign in again.");
  }, []);

  const handleSignedIn = useCallback((nextToken) => {
    setNotice("");
    setToken(nextToken);
  }, []);

  const handleSignOut = useCallback(() => {
    setToken(null);
    setNotice("You have been signed out.");
  }, []);

  return token ? (
    <UsersPanel token={token} onExpired={handleExpired} onSignOut={handleSignOut} />
  ) : (
    <LoginForm notice={notice} onSignedIn={handleSignedIn} />
  );
}
