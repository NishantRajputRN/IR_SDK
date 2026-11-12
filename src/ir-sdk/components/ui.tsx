import { Pressable, StyleSheet, Text } from 'react-native';
import type { ReactNode } from 'react';

type ActionButtonProps = {
  label: string;
  icon?: ReactNode;
  hideLabel?: boolean;
  onPress?: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
};

export function ActionButton({
  label,
  icon,
  hideLabel,
  onPress,
  variant = 'primary',
  disabled,
}: ActionButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.actionButton,
        variant === 'secondary' ? styles.secondary : styles.primary,
      ]}
    >
      {icon}
      {!hideLabel && <Text
        style={[
          styles.actionText,
          variant === 'secondary' ? styles.secondaryText : styles.primaryText,
        ]}
      >
        {label}
      </Text>}
    </Pressable>
  );
}

type IconButtonProps = {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
};

export function IconButton({ label, onPress, disabled }: IconButtonProps) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={styles.iconButton}>
      <Text style={styles.iconText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  actionButton: {
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    backgroundColor: '#168fbe',
  },
  secondary: {
    backgroundColor: '#e8f5fa',
  },
  actionText: {
    fontWeight: '700',
    textAlign: 'center',
  },
  primaryText: {
    color: '#fff',
  },
  secondaryText: {
    color: '#176e92',
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
  },
});
