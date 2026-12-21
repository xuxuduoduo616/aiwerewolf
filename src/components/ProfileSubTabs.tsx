import React from 'react';
import TabBar from './TabBar';

export type ProfileSubTab = 'outfits' | 'skins' | 'history';

interface Props {
  active: ProfileSubTab;
  onSelect: (tab: ProfileSubTab) => void;
  /** Which tabs to show. Defaults to all three. */
  tabs?: readonly ProfileSubTab[];
}

const TABS = [
  { key: 'outfits' as const, label: 'Outfits' },
  { key: 'skins' as const,   label: 'Skins' },
  { key: 'history' as const, label: 'History' },
];

const ProfileSubTabs: React.FC<Props> = ({ active, onSelect, tabs }) => (
  <TabBar
    id="profile"
    label="Profile categories"
    tabs={tabs ? TABS.filter(tab => tabs.includes(tab.key)) : TABS}
    active={active}
    onSelect={onSelect}
  />
);

export default ProfileSubTabs;
