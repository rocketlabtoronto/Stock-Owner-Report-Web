import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { BrowserRouter } from "react-router-dom";
import { CustomControllerProvider } from "context";  // Adjust path if needed
import { syncSessionStore } from "stores/useSessionStore";
import { watchForDeletedAccount } from "services/deletedAccountService";

syncSessionStore();
watchForDeletedAccount();

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <BrowserRouter>
    <CustomControllerProvider>
      <App />
    </CustomControllerProvider>
  </BrowserRouter>
);
