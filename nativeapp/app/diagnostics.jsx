import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '../src/components/AppButton';
import { AppCard } from '../src/components/AppCard';
import { ScreenContainer } from '../src/components/ScreenContainer';
import {
  clearEntries,
  deviceInfo,
  getEntries,
  getInstallId,
  sendPending,
  subscribe,
} from '../src/diagnostics/clientLog';
import { brand } from '../src/theme/colors';
import { radius } from '../src/theme/theme';
import { type } from '../src/theme/typography';

// หน้า "ประวัติปัญหา" — อยู่นอกกลุ่ม (app) เพื่อเปิดได้แม้ยังไม่ได้ login (เคส login ไม่ได้เอง)
// หน้างานเปิดดู/ถ่ายรูปส่งทีมได้ทันที และกดส่งขึ้น server เองได้ถ้ายังค้างส่ง

const FILTERS = [
  { key: 'problems', label: 'เฉพาะปัญหา' },
  { key: 'all', label: 'ทั้งหมด' },
];

const LEVEL_STYLE = {
  error: { color: brand.error.dark, bg: brand.error.lighter, icon: 'alert-circle' },
  warn: { color: brand.warning.darker, bg: brand.warning.lighter, icon: 'alert' },
  info: { color: brand.grey[600], bg: brand.grey[300], icon: 'information-outline' },
};

const NET_LABEL = { WIFI: 'Wi-Fi', CELLULAR: '4G/มือถือ', NONE: 'ไม่มีเน็ต', UNKNOWN: '?' };

function formatTime(iso) {
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export default function DiagnosticsScreen() {
  const router = useRouter();
  const [entries, setEntries] = useState(getEntries());
  const [filter, setFilter] = useState('problems');
  const [sending, setSending] = useState(false);
  const [expandedId, setExpandedId] = useState(null);

  useEffect(() => subscribe(setEntries), []);

  const unsent = entries.filter((e) => !e.sent).length;
  const visible = useMemo(() => {
    const list = filter === 'problems' ? entries.filter((e) => e.level !== 'info') : entries;
    return [...list].reverse().slice(0, 150);
  }, [entries, filter]);

  const handleSend = async () => {
    setSending(true);
    try {
      const count = await sendPending({ force: true });
      Alert.alert('ส่งแล้ว', count > 0 ? `ส่งขึ้น server ${count} รายการ` : 'ไม่มีรายการค้างส่ง');
    } catch (err) {
      Alert.alert('ส่งไม่สำเร็จ', err?.message || 'ต่อ server ไม่ได้ — ระบบจะลองส่งให้เองเมื่อเน็ตกลับมา');
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    Alert.alert('ล้างประวัติปัญหา', 'ลบรายการทั้งหมดในเครื่องนี้? (รายการที่ส่งขึ้น server แล้วยังอยู่ใน log ฝั่ง server)', [
      { text: 'ยกเลิก', style: 'cancel' },
      { text: 'ล้าง', style: 'destructive', onPress: () => clearEntries() },
    ]);
  };

  return (
    <ScreenContainer style={styles.container}>
      <Pressable onPress={() => router.back()} style={styles.backButton} hitSlop={8}>
        <MaterialCommunityIcons name="chevron-left" size={22} color={brand.grey[700]} />
        <Text style={[type.body2, styles.backLabel]}>กลับ</Text>
      </Pressable>

      <Text style={[type.h3, styles.title]}>ประวัติปัญหา</Text>

      <AppCard style={styles.infoCard}>
        <Text style={[type.caption, styles.muted]}>
          เครื่อง {deviceInfo.brand} {deviceInfo.model} · {deviceInfo.os} · แอป v{deviceInfo.appVersion}
        </Text>
        <Text style={[type.caption, styles.muted]}>รหัสเครื่อง: {getInstallId() || '-'}</Text>
        <Text style={[type.body2, unsent > 0 ? styles.unsent : styles.allSent]}>
          {unsent > 0 ? `ยังไม่ได้ส่งขึ้น server ${unsent} รายการ` : 'ส่งขึ้น server ครบแล้ว'}
        </Text>
        <View style={styles.actions}>
          <AppButton variant="filled" onPress={handleSend} loading={sending} disabled={sending} style={styles.actionBtn}>
            ส่งขึ้น server ตอนนี้
          </AppButton>
          <AppButton variant="outlined" onPress={handleClear} style={styles.actionBtn}>
            ล้าง
          </AppButton>
        </View>
      </AppCard>

      <View style={styles.filters}>
        {FILTERS.map((f) => (
          <Pressable
            key={f.key}
            onPress={() => setFilter(f.key)}
            style={[styles.filterChip, filter === f.key && styles.filterChipActive]}
          >
            <Text style={[type.body2, filter === f.key ? styles.filterTextActive : styles.filterText]}>{f.label}</Text>
          </Pressable>
        ))}
      </View>

      {visible.length === 0 ? (
        <Text style={[type.body2, styles.muted]}>ยังไม่มีรายการ</Text>
      ) : (
        visible.map((entry) => {
          const level = LEVEL_STYLE[entry.level] || LEVEL_STYLE.info;
          const expanded = expandedId === entry.id;
          return (
            <Pressable key={entry.id} onPress={() => setExpandedId(expanded ? null : entry.id)}>
              <AppCard style={styles.entry}>
                <View style={styles.entryHead}>
                  <View style={[styles.levelBadge, { backgroundColor: level.bg }]}>
                    <MaterialCommunityIcons name={level.icon} size={16} color={level.color} />
                  </View>
                  <Text style={[type.caption, styles.muted, styles.entryTime]}>
                    {formatTime(entry.ts)}
                    {entry.repeat > 1 ? ` · ซ้ำ ${entry.repeat} ครั้ง` : ''}
                    {entry.ctx?.net && entry.ctx.net !== 'UNKNOWN' ? ` · ${NET_LABEL[entry.ctx.net] || entry.ctx.net}` : ''}
                    {entry.sent ? '' : ' · ยังไม่ส่ง'}
                  </Text>
                </View>
                <Text style={[type.body2, { color: level.color }]}>{entry.msg}</Text>
                <Text style={[type.caption, styles.muted]}>
                  {entry.kind}
                  {entry.ctx?.screen ? ` · หน้า ${entry.ctx.screen}` : ''}
                  {entry.ctx?.username ? ` · ${entry.ctx.username}` : ''}
                </Text>
                {expanded ? (
                  <Text style={[type.caption, styles.detail]} selectable>
                    {JSON.stringify({ data: entry.data, ctx: entry.ctx }, null, 2)}
                  </Text>
                ) : null}
              </AppCard>
            </Pressable>
          );
        })
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  container: { gap: 12 },
  backButton: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 2 },
  backLabel: { color: brand.grey[700] },
  title: { color: brand.grey[800] },
  infoCard: { gap: 6 },
  muted: { color: brand.grey[500] },
  unsent: { color: brand.warning.darker },
  allSent: { color: brand.success.dark },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  actionBtn: { flex: 1 },
  filters: { flexDirection: 'row', gap: 8 },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: brand.grey[300],
  },
  filterChipActive: { backgroundColor: brand.primary.main },
  filterText: { color: brand.grey[700] },
  filterTextActive: { color: brand.primary.contrastText },
  entry: { gap: 4 },
  entryHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  levelBadge: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  entryTime: { flex: 1 },
  detail: { color: brand.grey[700], fontFamily: 'monospace', marginTop: 6 },
});
