import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Contacts from 'expo-contacts/legacy';
import { FilledTonalButton, Host, Column as ComposeColumn, Row as ComposeRow, Text as ComposeText } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, paddingAll, weight } from '@expo/ui/jetpack-compose/modifiers';
import { setBackgroundColorAsync } from 'expo-system-ui';
import type { ExistingContact } from 'expo-contacts/legacy';

type Draft = {
  name: string;
  phone: string;
  email: string;
  address: string;
  birthday: string;
  note: string;
};

const emptyDraft: Draft = { name: '', phone: '', email: '', address: '', birthday: '', note: '' };
const colors = { bg: '#f7f6fa', surface: '#ffffff', ink: '#191a20', muted: '#62636a', primary: '#6750a4', tint: '#eee8f7', line: '#e5e1e9', danger: '#b3261e' };

function logFailure(action: string, error: unknown): void {
  console.error(`[Contacts] ${action} failed`, error);
  Alert.alert('Could not complete action', `${action} failed. Please try again.`);
}

function contactName(contact: ExistingContact): string {
  return contact.name?.trim() || [contact.firstName, contact.middleName, contact.lastName].filter(Boolean).join(' ') || 'Unnamed contact';
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || '?';
}

function dateText(date?: Contacts.Date): string {
  if (!date) return '';
  return `${date.year ? `${date.year}-` : ''}${String(date.month + 1).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function parseDate(value: string): Contacts.Date | undefined {
  if (!value.trim()) return undefined;
  const fullDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  const monthDay = /^(\d{2})-(\d{2})$/.exec(value.trim());
  if (!fullDate && !monthDay) throw new Error(`Birthday must use YYYY-MM-DD or MM-DD: ${value}`);
  const year = fullDate ? Number(fullDate[1]) : undefined;
  const month = Number(fullDate?.[2] ?? monthDay?.[1]) - 1;
  const day = Number(fullDate?.[3] ?? monthDay?.[2]);
  const validationYear = year ?? 2000;
  const check = new Date(validationYear, month, day);
  if (check.getFullYear() !== validationYear || check.getMonth() !== month || check.getDate() !== day) throw new Error(`Invalid birthday: ${value}`);
  return { ...(year ? { year } : {}), month, day };
}

function App(): React.JSX.Element {
  const [permission, setPermission] = useState<Contacts.PermissionResponse | null>(null);
  const [contacts, setContacts] = useState<ExistingContact[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ExistingContact | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);

  useEffect(() => { void setBackgroundColorAsync(colors.bg).catch((error: unknown) => logFailure('Set app background', error)); }, []);

  const load = useCallback(async () => {
    try {
      const result = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Emails, Contacts.Fields.Addresses, Contacts.Fields.Birthday, Contacts.Fields.Note, Contacts.Fields.Image, Contacts.Fields.RawImage, Contacts.Fields.IsFavorite], sort: Contacts.SortTypes.FirstName });
      setContacts(result.data.sort((a, b) => contactName(a).localeCompare(contactName(b), undefined, { sensitivity: 'base' })));
    } catch (error) { logFailure('Load contacts', error); }
  }, []);

  useEffect(() => {
    let mounted = true;
    void Contacts.getPermissionsAsync().then((result) => {
      if (!mounted) return;
      setPermission(result);
      if (result.granted) void load();
    }).catch((error: unknown) => logFailure('Check contacts permission', error));
    return () => { mounted = false; };
  }, [load]);

  const askPermission = async (): Promise<void> => {
    try {
      const result = await Contacts.requestPermissionsAsync();
      setPermission(result);
      if (result.granted) await load();
    } catch (error) { logFailure('Request contacts permission', error); }
  };

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return contacts.filter((contact) => !needle || [contactName(contact), ...(contact.phoneNumbers ?? []).map((item) => item.number ?? ''), ...(contact.emails ?? []).map((item) => item.email ?? '')].join(' ').toLocaleLowerCase().includes(needle))
      .sort((a, b) => Number(Boolean(b.isFavorite)) - Number(Boolean(a.isFavorite)) || contactName(a).localeCompare(contactName(b), undefined, { sensitivity: 'base' }));
  }, [contacts, query]);

  const sections = useMemo(() => {
    const output: { title: string; people: ExistingContact[] }[] = [];
    let current = '';
    for (const contact of visible) {
      const letter = contactName(contact)[0]?.toLocaleUpperCase() ?? '#';
      const key = contact.isFavorite ? '★' : letter;
      if (key !== current) { output.push({ title: key, people: [] }); current = key; }
      output[output.length - 1]?.people.push(contact);
    }
    return output;
  }, [visible]);

  const beginEdit = (contact?: ExistingContact): void => {
    setDraft(contact ? {
      name: contactName(contact), phone: contact.phoneNumbers?.map((item) => item.number).filter(Boolean).join(', ') ?? '',
      email: contact.emails?.map((item) => item.email).filter(Boolean).join(', ') ?? '',
      address: contact.addresses?.map((item) => [item.street, item.city, item.region, item.postalCode, item.country].filter(Boolean).join(', ')).join('; ') ?? '',
      birthday: dateText(contact.birthday), note: contact.note ?? '',
    } : emptyDraft);
    setEditing(true);
  };

  const save = async (): Promise<void> => {
    if (!draft.name.trim()) { Alert.alert('Name required', 'Enter a name for this contact.'); return; }
    setBusy(true);
    try {
      const phoneNumbers = draft.phone.split(',').map((number) => number.trim()).filter(Boolean).map((number) => ({ number, label: 'mobile' }));
      const emails = draft.email.split(',').map((email) => email.trim()).filter(Boolean).map((email) => ({ email, label: 'other' }));
      const addressParts = draft.address.split(',').map((part) => part.trim()).filter(Boolean);
      const addresses = addressParts.length ? [{ street: addressParts[0], city: addressParts[1], region: addressParts[2], postalCode: addressParts[3], country: addressParts.slice(4).join(', '), label: 'home' }] : [];
      const birthday = parseDate(draft.birthday);
      const name = draft.name.trim();
      const names = name.split(/\s+/);
      const data: Contacts.Contact = {
        contactType: Contacts.ContactTypes.Person,
        name,
        firstName: names[0],
        lastName: names.slice(1).join(' '),
        phoneNumbers,
        emails,
        addresses,
        note: draft.note.trim(),
        ...(birthday ? { birthday } : {}),
        ...(selected ? { isFavorite: selected.isFavorite } : {}),
      };
      if (selected) await Contacts.updateContactAsync({ id: selected.id, ...data });
      else await Contacts.addContactAsync(data);
      setEditing(false);
      setSelected(null);
      await load();
    } catch (error) { logFailure('Save contact', error); }
    finally { setBusy(false); }
  };

  const field = (label: string, value: string, key: keyof Draft, multiline = false) => (
    <View style={styles.field} key={key}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput accessibilityLabel={label} value={value} onChangeText={(text) => setDraft((current) => ({ ...current, [key]: text }))} placeholder={label} placeholderTextColor={colors.muted} multiline={multiline} style={[styles.input, multiline && styles.multiline]} />
    </View>
  );

  const openLink = async (url: string): Promise<void> => {
    try {
      if (await Linking.canOpenURL(url)) await Linking.openURL(url);
      else Alert.alert('No app available', 'There is no app installed to open this link.');
    } catch (error) { logFailure('Open contact link', error); }
  };

  const toggleFavorite = async (contact: ExistingContact): Promise<void> => {
    try {
      await Contacts.updateContactAsync({ id: contact.id, isFavorite: !contact.isFavorite });
      await load();
      if (selected?.id === contact.id) setSelected({ ...contact, isFavorite: !contact.isFavorite });
    } catch (error) { logFailure('Update favourite', error); }
  };

  const remove = (contact: ExistingContact): void => Alert.alert('Delete contact?', `Delete ${contactName(contact)} from this device?`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { void Contacts.removeContactAsync(contact.id).then(async () => { setSelected(null); await load(); }).catch((error: unknown) => logFailure('Delete contact', error)); } },
  ]);

  const rows = sections.map((section) => <SectionPeople key={section.title} title={section.title} people={section.people} onSelect={setSelected} />);

  const detailRows = selected ? [
    ...(selected.phoneNumbers ?? []).map((item, index) => <DetailRow key={`phone-${index}`} label={item.label ?? 'Phone'} value={item.number ?? ''} onPress={() => void openLink(`tel:${item.number ?? ''}`)} secondAction={() => void openLink(`sms:${item.number ?? ''}`)} />),
    ...(selected.emails ?? []).map((item, index) => <DetailRow key={`email-${index}`} label={item.label ?? 'Email'} value={item.email ?? ''} onPress={() => void openLink(`mailto:${item.email ?? ''}`)} />),
    ...(selected.addresses ?? []).map((item, index) => <DetailRow key={`address-${index}`} label="Address" value={[item.street, item.city, item.region, item.postalCode, item.country].filter(Boolean).join(', ')} />),
    ...(selected.birthday ? [<DetailRow key="birthday" label="Birthday" value={dateText(selected.birthday)} />] : []),
    ...(selected.note ? [<DetailRow key="note" label="Notes" value={selected.note} />] : []),
  ] : [];
  const hasDetails = Boolean(selected && (selected.phoneNumbers?.length || selected.emails?.length || selected.addresses?.length || selected.birthday || selected.note));

  const permissionGranted = permission?.granted ?? false;
  return (
      <View style={styles.screen}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.bg} />
        <ContactsHeader onAdd={() => beginEdit()} />
        {permissionGranted ? <>
          <TextInput value={query} onChangeText={setQuery} placeholder="Search name, phone or email" placeholderTextColor={colors.muted} style={styles.search} />
          <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
            {contacts.length === 0 ? <Empty title="Your contacts will appear here" detail="Add someone to keep their details close at hand." /> : visible.length === 0 ? <Empty title="No matches" detail="Try a different name, number or email." /> : rows}
          </ScrollView>
        </> : <View style={styles.permission}><View style={styles.permissionIcon}><Text style={styles.permissionGlyph}>♧</Text></View><Text style={styles.emptyTitle}>Your contacts, all together</Text><Text style={styles.emptyBody}>Allow access to see and manage the contacts saved on this device.</Text><Pressable onPress={() => void askPermission()} style={styles.primaryButton}><Text style={styles.primaryText}>Allow access</Text></Pressable></View>}

        <Modal visible={selected !== null} animationType="slide" onRequestClose={() => setSelected(null)}>
          <View style={styles.modalScreen}>
            {selected ? <>
              <View style={styles.modalTop}><Pressable onPress={() => setSelected(null)}><Text style={styles.back}>‹</Text></Pressable><View style={styles.modalActions}><Pressable onPress={() => void toggleFavorite(selected)}><Text style={styles.actionText}>{selected.isFavorite ? '★' : '☆'}</Text></Pressable><Pressable onPress={() => beginEdit(selected)}><Text style={styles.actionText}>Edit</Text></Pressable><Pressable onPress={() => remove(selected)}><Text style={[styles.actionText, { color: colors.danger }]}>Delete</Text></Pressable></View></View>
              <ScrollView contentContainerStyle={styles.detail}>
                <Avatar contact={selected} large /><Text style={styles.detailName}>{contactName(selected)}</Text>
                {detailRows}
                {!hasDetails ? <Text style={styles.emptyBody}>No additional details</Text> : null}
              </ScrollView>
            </> : null}
          </View>
        </Modal>

        <Modal visible={editing} animationType="slide" onRequestClose={() => setEditing(false)}>
          <View style={styles.modalScreen}><View style={styles.modalTop}><Pressable onPress={() => setEditing(false)}><Text style={styles.cancel}>Cancel</Text></Pressable><Text style={styles.formTitle}>{draft === emptyDraft ? 'New contact' : selected ? 'Edit contact' : 'New contact'}</Text><Pressable disabled={busy} onPress={() => void save()}><Text style={styles.save}>{busy ? 'Saving…' : 'Save'}</Text></Pressable></View>
                <ScrollView contentContainerStyle={styles.form}>{field('Name', draft.name, 'name')}{field('Phone numbers (comma separated)', draft.phone, 'phone')}{field('Email addresses (comma separated)', draft.email, 'email')}{field('Address', draft.address, 'address', true)}{field('Birthday (YYYY-MM-DD or MM-DD)', draft.birthday, 'birthday')}{field('Notes', draft.note, 'note', true)}</ScrollView>
          </View>
        </Modal>
      </View>
  );
}

function SectionPeople({ title, people, onSelect }: { title: string; people: ExistingContact[]; onSelect: (person: ExistingContact) => void }) {
  const items = people.map((person) => (
    <Pressable key={person.id} onPress={() => onSelect(person)} style={styles.person}>
      <Avatar contact={person} />
      <View style={styles.personBody}><Text style={styles.personName}>{contactName(person)}</Text><Text numberOfLines={1} style={styles.personSub}>{person.phoneNumbers?.[0]?.number ?? person.emails?.[0]?.email ?? 'No details'}</Text></View>
      {person.isFavorite ? <Text style={styles.star}>★</Text> : null}
    </Pressable>
  ));
  return <View><Text style={styles.section}>{title}</Text>{items}</View>;
}

function ContactsHeader({ onAdd }: { onAdd: () => void }): React.JSX.Element {
  return (
    <Host style={{ width: '100%', height: 104 }}>
      <ComposeRow modifiers={[fillMaxWidth(), paddingAll(20)]} verticalAlignment="center" horizontalArrangement="spaceBetween">
        <ComposeColumn modifiers={[weight(1)]} verticalArrangement="top" horizontalAlignment="start">
          <ComposeText style={{ typography: 'labelSmall' }} color={colors.primary}>YOUR PEOPLE</ComposeText>
          <ComposeText style={{ typography: 'headlineLarge' }} color={colors.ink}>Contacts</ComposeText>
        </ComposeColumn>
        <FilledTonalButton onClick={onAdd} colors={{ containerColor: '#eaddff', contentColor: '#21005d' }}>
          <ComposeText style={{ typography: 'titleLarge' }} color="#21005d">＋</ComposeText>
        </FilledTonalButton>
      </ComposeRow>
    </Host>
  );
}

function Avatar({ contact, large = false }: { contact: ExistingContact; large?: boolean }): React.JSX.Element {
  const uri = contact.image?.uri ?? contact.rawImage?.uri;
  return <View style={[styles.avatar, large && styles.avatarLarge]}>{uri ? <Image source={{ uri }} style={[styles.avatarImage, large && styles.avatarLarge]} /> : <Text style={[styles.avatarText, large && styles.avatarTextLarge]}>{initials(contactName(contact))}</Text>}</View>;
}

function Empty({ title, detail }: { title: string; detail: string }): React.JSX.Element {
  return <View style={styles.empty}><Text style={styles.emptyTitle}>{title}</Text><Text style={styles.emptyBody}>{detail}</Text></View>;
}

function DetailRow({ label, value, onPress, secondAction }: { label: string; value: string; onPress?: () => void; secondAction?: () => void }): React.JSX.Element {
  return <View style={styles.detailCard}><View style={styles.detailRow}><View style={styles.detailText}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailValue}>{value}</Text></View>{onPress ? <Pressable onPress={onPress} style={styles.smallAction}><Text style={styles.smallActionText}>{label === 'Email' ? 'Email' : 'Call'}</Text></Pressable> : null}{secondAction ? <Pressable onPress={secondAction} style={styles.smallAction}><Text style={styles.smallActionText}>Text</Text></Pressable> : null}</View></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, paddingTop: 28 }, topBar: { paddingHorizontal: 24, paddingBottom: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, eyebrow: { color: colors.primary, fontSize: 11, letterSpacing: 1.8, fontWeight: '700' }, title: { color: colors.ink, fontSize: 32, fontWeight: '700', marginTop: 3 }, addButton: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }, addText: { color: '#fff', fontSize: 30, lineHeight: 34, fontWeight: '300' }, search: { marginHorizontal: 20, marginBottom: 12, borderRadius: 18, paddingHorizontal: 18, height: 52, backgroundColor: '#eeedf2', color: colors.ink, fontSize: 16 }, list: { paddingHorizontal: 20, paddingBottom: 32 }, section: { color: colors.primary, fontWeight: '700', fontSize: 13, paddingTop: 18, paddingBottom: 7, paddingLeft: 8 }, person: { minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 14 }, personBody: { flex: 1, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line }, personName: { color: colors.ink, fontSize: 16, fontWeight: '600' }, personSub: { color: colors.muted, marginTop: 4, fontSize: 13 }, avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }, avatarText: { color: colors.primary, fontSize: 16, fontWeight: '700' }, avatarImage: { width: 48, height: 48 }, star: { color: colors.primary, fontSize: 20, paddingHorizontal: 8 }, permission: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 42, paddingBottom: 60 }, permissionIcon: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', marginBottom: 24 }, permissionGlyph: { color: colors.primary, fontSize: 42 }, empty: { alignItems: 'center', paddingHorizontal: 32, paddingVertical: 84 }, emptyTitle: { fontSize: 22, fontWeight: '700', color: colors.ink, textAlign: 'center' }, emptyBody: { color: colors.muted, fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10 }, primaryButton: { marginTop: 24, borderRadius: 24, paddingHorizontal: 26, paddingVertical: 14, backgroundColor: colors.primary }, primaryText: { color: '#fff', fontWeight: '700', fontSize: 15 }, modalScreen: { flex: 1, backgroundColor: colors.bg, paddingTop: 22 }, modalTop: { minHeight: 58, paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, back: { color: colors.primary, fontSize: 36 }, modalActions: { flexDirection: 'row', gap: 20, alignItems: 'center' }, actionText: { color: colors.primary, fontSize: 16, fontWeight: '600' }, detail: { alignItems: 'center', paddingHorizontal: 20, paddingBottom: 36 }, avatarLarge: { width: 116, height: 116, borderRadius: 58, marginTop: 22 }, avatarTextLarge: { fontSize: 36 }, detailName: { color: colors.ink, fontSize: 28, fontWeight: '700', marginTop: 18, marginBottom: 20 }, detailCard: { width: '100%', borderRadius: 18, backgroundColor: colors.surface, padding: 16, marginTop: 10 }, detailRow: { flexDirection: 'row', alignItems: 'center' }, detailText: { flex: 1 }, detailLabel: { color: colors.primary, fontSize: 12, fontWeight: '600' }, detailValue: { color: colors.ink, fontSize: 16, marginTop: 5 }, smallAction: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 16, backgroundColor: colors.tint, marginLeft: 6 }, smallActionText: { color: colors.primary, fontWeight: '600' }, cancel: { color: colors.primary, fontSize: 15 }, formTitle: { color: colors.ink, fontSize: 18, fontWeight: '700' }, save: { color: colors.primary, fontWeight: '700', fontSize: 15 }, form: { padding: 20, paddingBottom: 40 }, field: { marginBottom: 17 }, fieldLabel: { color: colors.muted, fontSize: 13, marginBottom: 6 }, input: { minHeight: 52, paddingHorizontal: 15, paddingVertical: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, color: colors.ink, fontSize: 16 }, multiline: { minHeight: 86, textAlignVertical: 'top' } });

export default App;
