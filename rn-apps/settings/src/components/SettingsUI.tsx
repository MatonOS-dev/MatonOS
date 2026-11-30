import { useEffect, useState, type ReactNode } from "react";
import {
  unstable_getMaterialSymbolSourceAsync,
  type AndroidSymbol,
} from "expo-symbols";
import { type ImageSourcePropType } from "react-native";
import {
  Card,
  Column,
  FilledTonalButton,
  Icon,
  ListItem,
  RadioButton,
  Row,
  Switch,
  Text,
  TextButton,
  useMaterialColors,
} from "@expo/ui/jetpack-compose";
import {
  fillMaxHeight,
  clickable,
  fillMaxWidth,
  paddingAll,
  weight,
  width,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import { usePathname, useRouter } from "expo-router";
import { useDeveloperOptions } from "../context/DeveloperOptionsContext";
import { copy } from "../strings";
import devicesIcon from "../../assets/icons/devices.xml";
import developerIcon from "../../assets/icons/developer.xml";
import infoIcon from "../../assets/icons/info.xml";
import installIcon from "../../assets/icons/install.xml";

type Section =
  | "gapps"
  | "install"
  | "system-update"
  | "display"
  | "wireless"
  | "audio"
  | "system-usage"
  | "drives-storage"
  | "cameras"
  | "power"
  | "app-settings"
  | "system-components"
  | "developer"
  | "about"
  | "account";
type NavEntry = {
  id: Section;
  title: string;
  symbol: AndroidSymbol;
  fallback: number;
};
const navItems: Record<Section, NavEntry> = {
  gapps: {
    id: "gapps",
    title: copy.gapps,
    symbol: "deployed_code",
    fallback: installIcon,
  },
  install: {
    id: "install",
    title: copy.install,
    symbol: "download",
    fallback: installIcon,
  },
  "system-update": {
    id: "system-update",
    title: copy.systemUpdate,
    symbol: "system_update",
    fallback: installIcon,
  },
  display: { id: "display", title: copy.display, symbol: "desktop_windows", fallback: devicesIcon },
  wireless: { id: "wireless", title: copy.wireless, symbol: "wifi", fallback: devicesIcon },
  audio: { id: "audio", title: copy.audio, symbol: "volume_up", fallback: devicesIcon },
  "system-usage": { id: "system-usage", title: "System usage", symbol: "monitor_heart", fallback: devicesIcon },
  "drives-storage": { id: "drives-storage", title: "Drives & storage", symbol: "storage", fallback: devicesIcon },
  cameras: { id: "cameras", title: copy.cameras, symbol: "photo_camera", fallback: devicesIcon },
  power: { id: "power", title: copy.powerPage, symbol: "battery_full", fallback: devicesIcon },
  "app-settings": {
    id: "app-settings",
    title: copy.appSettings,
    symbol: "settings_applications",
    fallback: devicesIcon,
  },
  "system-components": {
    id: "system-components",
    title: copy.systemComponents,
    symbol: "settings_applications",
    fallback: devicesIcon,
  },
  developer: {
    id: "developer",
    title: copy.developer,
    symbol: "code",
    fallback: developerIcon,
  },
  about: { id: "about", title: copy.about, symbol: "info", fallback: infoIcon },
  account: { id: "account", title: copy.account, symbol: "account_circle", fallback: infoIcon },
};
const symbolRequests = new Map<string, Promise<ImageSourcePropType | null>>();
const symbolSources = new Map<string, ImageSourcePropType>();
function resolveSymbol(symbol: AndroidSymbol) {
  let request = symbolRequests.get(symbol);
  if (!request) {
    request = unstable_getMaterialSymbolSourceAsync(symbol, 24, "#000000");
    symbolRequests.set(symbol, request);
    void request
      .then((source) => {
        if (source) symbolSources.set(symbol, source);
      })
      .catch(() => {});
  }
  return request;
}
export function useSymbolSource(
  symbol: AndroidSymbol,
  fallback: number,
): ImageSourcePropType {
  const [resolved, setResolved] = useState<{
    symbol: string;
    source: ImageSourcePropType;
  } | null>(null);
  useEffect(() => {
    let active = true;
    if (symbolSources.has(symbol)) return;
    void resolveSymbol(symbol)
      .then((source) => {
        if (active && source) setResolved({ symbol, source });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [symbol]);
  return (
    symbolSources.get(symbol) ??
    (resolved?.symbol === symbol ? resolved.source : fallback)
  );
}

export function SettingsCard({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const colors = useMaterialColors();
  return (
    <Card
      colors={{
        containerColor: colors.surfaceContainerLow,
        contentColor: colors.onSurface,
      }}
      modifiers={[fillMaxWidth()]}
    >
      <Column
        modifiers={[fillMaxWidth(), paddingAll(20)]}
        verticalArrangement={{ spacedBy: 12 }}
        horizontalAlignment="start"
      >
        <Text style={{ typography: "titleLarge" }} color={colors.onSurface}>
          {title}
        </Text>
        {children}
      </Column>
    </Card>
  );
}

const rowSymbols: Record<string, AndroidSymbol> = {
  [copy.service]: "power_settings_new",
  [copy.systemState]: "monitor_heart",
  [copy.suspendSupport]: "bolt",
  [copy.minimumDrive]: "storage",
  [copy.capacity]: "database",
  [copy.connection]: "cable",
  [copy.device]: "devices",
  [copy.status]: "battery_full",
  [copy.power]: "power",
  [copy.wifi]: "wifi",
  [copy.bluetooth]: "bluetooth",
  [copy.audioOutput]: "volume_up",
  [copy.graphicsRenderer]: "desktop_windows",
  [copy.connectedCameras]: "photo_camera",
  [copy.osVersion]: "info",
  [copy.build]: "terminal",
  [copy.sdkLevel]: "developer_board",
  [copy.gappsDeviceId]: "fingerprint",
};
/** Small heading inside a card, above a group of controls. */
export function SubHeading({ title }: { title: string }) {
  const colors = useMaterialColors();
  return (
    <Text style={{ typography: "titleSmall" }} color={colors.onSurfaceVariant}>
      {title}
    </Text>
  );
}

/** The live value above a slider, sized like a row label. */
export function SliderLabel({ text }: { text: string }) {
  const colors = useMaterialColors();
  return (
    <Text style={{ typography: "bodyLarge" }} color={colors.onSurface}>
      {text}
    </Text>
  );
}

export function StatusRow({
  label,
  value,
  supporting,
  onClick,
}: {
  label: string;
  value: string;
  supporting?: string;
  onClick?: () => void;
}) {
  const colors = useMaterialColors();
  const iconSource = useSymbolSource(rowSymbols[label] ?? "info", infoIcon);
  const modifiers = onClick ? [fillMaxWidth(), clickable(onClick)] : [fillMaxWidth()];
  return (
    <ListItem modifiers={modifiers}>
      <ListItem.HeadlineContent>
        <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 12 }}>
          <Icon
            source={iconSource}
            size={20}
            tint={colors.onSurfaceVariant}
            contentDescription={label}
          />
          <Text style={{ typography: "bodyLarge" }} color={colors.onSurface}>
            {label}
          </Text>
        </Row>
      </ListItem.HeadlineContent>
      {supporting ? (
        <ListItem.SupportingContent>
          <Text
            style={{ typography: "bodySmall" }}
            color={colors.onSurfaceVariant}
          >
            {supporting}
          </Text>
        </ListItem.SupportingContent>
      ) : null}
      <ListItem.TrailingContent>
        <Text
          style={{ typography: "bodyMedium" }}
          color={colors.onSurfaceVariant}
        >
          {value}
        </Text>
      </ListItem.TrailingContent>
    </ListItem>
  );
}

export function ActionButton({
  label,
  onClick,
  enabled = true,
  variant = "filled",
}: {
  label: string;
  onClick: () => void;
  enabled?: boolean;
  variant?: "filled" | "text";
}) {
  const colors = useMaterialColors();
  const content = (
    <Row
      verticalAlignment="center"
      horizontalArrangement="center"
      modifiers={[paddingAll(2)]}
    >
      <Text
        style={{ typography: "labelLarge" }}
        color={
          variant === "filled" ? colors.onPrimaryContainer : colors.primary
        }
      >
        {label}
      </Text>
    </Row>
  );
  return variant === "filled" ? (
    <FilledTonalButton
      onClick={onClick}
      enabled={enabled}
      colors={{
        containerColor: colors.primaryContainer,
        contentColor: colors.onPrimaryContainer,
        disabledContainerColor: colors.surfaceVariant,
        disabledContentColor: colors.onSurfaceVariant,
      }}
      modifiers={[paddingAll(4)]}
    >
      {content}
    </FilledTonalButton>
  ) : (
    <TextButton
      onClick={onClick}
      enabled={enabled}
      colors={{
        contentColor: colors.primary,
        disabledContentColor: colors.onSurfaceVariant,
      }}
    >
      {content}
    </TextButton>
  );
}

export function ModeRow({
  title,
  description,
  selected,
  onSelect,
}: {
  title: string;
  description: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const colors = useMaterialColors();
  return (
    <Row
      modifiers={[fillMaxWidth(), paddingAll(4), clickable(onSelect)]}
      verticalAlignment="center"
      horizontalArrangement="start"
    >
      <RadioButton
        selected={selected}
        onClick={onSelect}
        colors={{
          selectedColor: colors.primary,
          unselectedColor: colors.outline,
        }}
      />
      <Column
        modifiers={[weight(1), paddingAll(8)]}
        verticalArrangement={{ spacedBy: 3 }}
        horizontalAlignment="start"
      >
        <Text style={{ typography: "bodyLarge" }} color={colors.onSurface}>
          {title}
        </Text>
        <Text
          style={{ typography: "bodySmall" }}
          color={colors.onSurfaceVariant}
        >
          {description}
        </Text>
      </Column>
    </Row>
  );
}

export function ToggleRow({
  title,
  supporting,
  value,
  onChange,
}: {
  title: string;
  supporting: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const colors = useMaterialColors();
  const toggle = () => onChange(!value);
  return (
    <ListItem modifiers={[fillMaxWidth(), clickable(toggle)]}>
      <ListItem.HeadlineContent>
        <Text style={{ typography: "bodyLarge" }} color={colors.onSurface}>
          {title}
        </Text>
      </ListItem.HeadlineContent>
      <ListItem.SupportingContent>
        <Text
          style={{ typography: "bodySmall" }}
          color={colors.onSurfaceVariant}
        >
          {supporting}
        </Text>
      </ListItem.SupportingContent>
      <ListItem.TrailingContent>
        <Switch value={value} onCheckedChange={onChange} />
      </ListItem.TrailingContent>
    </ListItem>
  );
}

export function SectionHeader({
  title,
  summary,
}: {
  title: string;
  summary: string;
}) {
  const colors = useMaterialColors();
  return (
    <Column
      modifiers={[fillMaxWidth(), paddingAll(4)]}
      verticalArrangement={{ spacedBy: 4 }}
      horizontalAlignment="start"
    >
      <Text style={{ typography: "headlineLarge" }} color={colors.onSurface}>
        {title}
      </Text>
      <Text style={{ typography: "bodyLarge" }} color={colors.onSurfaceVariant}>
        {summary}
      </Text>
    </Column>
  );
}

function openSection(router: ReturnType<typeof useRouter>, section: Section) {
  // Tabs are top level: clear sub-page history instead of stacking tabs.
  if (router.canDismiss()) router.dismissAll();
  router.replace(`/${section}`);
}

function NavItem({
  section,
  selected,
}: {
  section: Section;
  selected: boolean;
}) {
  const colors = useMaterialColors();
  const router = useRouter();
  const item = navItems[section];
  const icon = useSymbolSource(item.symbol, item.fallback);
  const onClick = () => openSection(router, section);
  const content = (
    <Row
      modifiers={[fillMaxWidth(), paddingAll(4)]}
      verticalAlignment="center"
      horizontalArrangement={{ spacedBy: 12 }}
    >
      <Icon
        source={icon}
        size={22}
        tint={selected ? colors.onSecondaryContainer : colors.onSurfaceVariant}
        contentDescription={item.title}
      />
      <Text
        style={{ typography: "labelLarge" }}
        color={selected ? colors.onSecondaryContainer : colors.onSurfaceVariant}
      >
        {item.title}
      </Text>
    </Row>
  );
  // One button type for both states: FilledTonalButton pads its content wider
  // than TextButton, so switching types shifted the item sideways on select.
  const foreground = selected ? colors.onSecondaryContainer : colors.onSurfaceVariant;
  return (
    <TextButton
      onClick={onClick}
      colors={{
        containerColor: selected ? colors.secondaryContainer : "transparent",
        contentColor: foreground,
      }}
      modifiers={[fillMaxWidth()]}
    >
      {content}
    </TextButton>
  );
}

function LiveOnly({ live, children }: { live: boolean; children: ReactNode }) {
  return live ? <>{children}</> : null;
}

function InstalledOnly({
  live,
  children,
}: {
  live: boolean;
  children: ReactNode;
}) {
  return live ? null : <>{children}</>;
}

export function NavRail({ live }: { live: boolean }) {
  const colors = useMaterialColors();
  const pathname = usePathname();
  // "/" is the start page: System update.
  const current = pathname.slice(1) || "system-update";
  return (
    <Column
      modifiers={[width(248), fillMaxHeight(), verticalScroll(), paddingAll(16)]}
      verticalArrangement={{ spacedBy: 8 }}
      horizontalAlignment="start"
    >
      <Text style={{ typography: "headlineSmall" }} color={colors.onSurface}>
        {copy.app}
      </Text>
      <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>
        {copy.settings}
      </Text>
      <Column
        modifiers={[fillMaxWidth(), paddingAll(4)]}
        verticalArrangement={{ spacedBy: 8 }}
      >
        <LiveOnly live={live}>
          <NavItem section="install" selected={current === "install"} />
        </LiveOnly>
        <InstalledOnly live={live}>
          <NavItem
            section="system-update"
            selected={current === "system-update"}
          />
        </InstalledOnly>
        <NavItem section="display" selected={current === "display"} />
        <NavItem section="wireless" selected={current === "wireless"} />
        <NavItem section="audio" selected={current === "audio"} />
        <NavItem section="system-usage" selected={current === "system-usage"} />
        <NavItem section="drives-storage" selected={current === "drives-storage"} />
        <NavItem section="cameras" selected={current === "cameras"} />
        <NavItem section="power" selected={current === "power"} />
        <NavItem section="app-settings" selected={current.startsWith("app-settings")} />
        <NavItem section="account" selected={current === "account"} />
        <DeveloperOnly>
          <NavItem section="developer" selected={current === "developer"} />
        </DeveloperOnly>
        <NavItem section="about" selected={current === "about"} />
      </Column>
    </Column>
  );
}

function DeveloperOnly({ children }: { children: ReactNode }) {
  const { enabled, ready } = useDeveloperOptions();
  return ready && enabled ? <>{children}</> : null;
}

export function BackButton() {
  const colors = useMaterialColors();
  const router = useRouter();
  const icon = useSymbolSource("arrow_back", infoIcon);
  usePathname(); // re-render on navigation so canGoBack stays current
  if (!router.canGoBack()) return null;
  return (
    <TextButton
      onClick={() => router.back()}
      colors={{ contentColor: colors.primary }}
    >
      <Row
        verticalAlignment="center"
        horizontalArrangement={{ spacedBy: 6 }}
        modifiers={[paddingAll(4)]}
      >
        <Icon
          source={icon}
          size={20}
          tint={colors.primary}
          contentDescription={copy.back}
        />
        <Text style={{ typography: "labelLarge" }} color={colors.primary}>
          {copy.back}
        </Text>
      </Row>
    </TextButton>
  );
}
