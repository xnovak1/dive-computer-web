import { Component, signal } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import { listModels, setWasmUrl, type ListedModel } from "dive-computer-web";

// Only for the test. An application would pass a fixed URL, if it needs one at all.
const wasmUrl = new URLSearchParams(location.search).get("wasm-url");
if (wasmUrl) setWasmUrl(wasmUrl);

@Component({
  selector: "app-root",
  template: `
    <ul>
      @for (model of models(); track $index) {
        <li>{{ model.vendor }} {{ model.product }}</li>
      }
    </ul>
    <p role="alert">{{ error() }}</p>
  `,
})
class App {
  protected readonly models = signal<ListedModel[]>([]);
  protected readonly error = signal("");

  constructor() {
    listModels().then(
      (models) => this.models.set(models),
      (error: unknown) => this.error.set(String(error)),
    );
  }
}

bootstrapApplication(App).catch((error: unknown) => console.error(error));
