import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { color, space, type } from '../theme/theme';
import { Icon, type IconName } from './Icon';
import { Press } from './Press';

export type TabKey = 'home' | 'search' | 'library' | 'profile';

const TABS: Array<{ key: TabKey; icon: IconName; label: string }> = [
  { key: 'home', icon: 'house', label: 'Home' },
  { key: 'search', icon: 'search', label: 'Search' },
  { key: 'library', icon: 'list-music', label: 'Library' },
  { key: 'profile', icon: 'user-round', label: 'You' },
];

export function TabBar({
  active,
  onChange,
}: {
  active: TabKey;
  onChange: (key: TabKey) => void;
}): React.JSX.Element {
  return (
    <View style={styles.bar}>
      {TABS.map(tab => {
        const on = tab.key === active;
        return (
          <Press
            key={tab.key}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityLabel={tab.label}
            accessibilityState={{ selected: on }}
            scaleTo={0.94}
            style={styles.tab}>
            <Icon
              name={tab.icon}
              size={22}
              tint={on ? color.ink : color.inkMuted}
              strokeWidth={on ? 2 : 1.7}
            />
            <Text style={[styles.label, on && styles.labelOn]}>{tab.label}</Text>
            <View style={[styles.underline, on && styles.underlineOn]} />
          </Press>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: space.sm,
    paddingBottom: space.md,
    paddingHorizontal: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.line,
    backgroundColor: color.bg,
  },
  tab: { flex: 1, alignItems: 'center', gap: 3 },
  underline: {
    width: 14,
    height: 2,
    borderRadius: 1,
    backgroundColor: 'transparent',
    marginTop: 1,
  },
  underlineOn: { backgroundColor: color.ink },
  label: { ...type.label, fontSize: 9.5, letterSpacing: 0.9, color: color.inkDim },
  labelOn: { color: color.ink },
});
