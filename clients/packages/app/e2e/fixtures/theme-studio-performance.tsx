import { useState } from "react";
import { createRoot } from "react-dom/client";
import { initializeTildeI18n } from "@tilde/i18n";
import {
  TildeWebClientSettingsProvider,
  TildeClientSettingsI18nProvider,
} from "../../src/components/tildeClientSettings";
import { TildeAppearanceProvider } from "../../src/components/tildeAppearance";
import {
  CustomThemeStudio,
  ThemePicker,
} from "../../src/components/tildeCustomThemeStudio";
import "../../src/styles.css";

initializeTildeI18n(["en"]);

function Fixture() {
  const [open, setOpen] = useState(true);
  const picker = new URLSearchParams(location.search).has("picker");
  return (
    <TildeWebClientSettingsProvider>
      <TildeClientSettingsI18nProvider>
        <TildeAppearanceProvider>
          {!picker && (
            <button type="button" onClick={() => setOpen((current) => !current)}>
              {open ? "Close studio" : "Open studio"}
            </button>
          )}
          <div style={{ width: "min(400px, calc(100vw - 80px))", margin: 40 }}>
            {picker ? <ThemePicker /> : open ? <CustomThemeStudio /> : null}
          </div>
        </TildeAppearanceProvider>
      </TildeClientSettingsI18nProvider>
    </TildeWebClientSettingsProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
