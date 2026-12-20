import { render } from "@solidjs/web";
import "soulwindow/css";
import "soulwindow/css/pro/daw.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import "./app.css";
import "./theme.ts";
import "./i18n.ts";
import { App } from "./App.tsx";
import { setScriptUi } from "./scripts.ts";
import { messageBoxScriptUi } from "./dialogs/MessageBox.tsx";
import { reloadScripts, scripts } from "./app-script.ts";

setScriptUi(messageBoxScriptUi);
// Scripts run before (Tools > Execute script file) run again at start.
if (scripts().length > 0) void reloadScripts();

render(() => <App />, document.getElementById("app")!);
