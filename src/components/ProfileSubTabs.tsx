import React from 'react';
import TabBar from './TabBar';

export type ProfileSubTab = 'outfits' | 'skins' | 'history';

interface Props {
  active: ProfileSubTab;
  onSelect: (tab: ProfileSubTab) => void;
}

const TABS = [
  { key: 'outfits' as const, label: 'Outfits' },
  { key: 'skins' as const,   label: 'Skins' },
  { key: 'history' as const, label: 'History' },
];

const ProfileSubTabs: React.FC<Props> = ({ active, onSelect }) => (
  <TabBar id="profile" label="Profile categories" tabs={TABS} active={active} onSelect={onSelect} />
);

export default ProfileSubTabs;
