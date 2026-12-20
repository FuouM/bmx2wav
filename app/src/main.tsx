import { render } from "@solidjs/web";
import "soulwindow/css";
import "soulwindow/css/pro/daw.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import "./app.css";
import "./theme.ts";
import { App } from "./App.tsx";
import { setScriptUi } from "./scripts.ts";
import { messageBoxScriptUi } from "./dialogs/MessageBox.tsx";

setScriptUi(messageBoxScriptUi);

render(() => <App />, document.getElementById("app")!);
