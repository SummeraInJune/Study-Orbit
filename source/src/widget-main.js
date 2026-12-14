import { createApp } from "vue";
import WidgetApp from "./WidgetApp.vue";
import "./styles.css";
import "./widgets.css";

document.documentElement.setAttribute("data-theme", "dark");
document.documentElement.classList.add("widget-document");
createApp(WidgetApp).mount("#app");
