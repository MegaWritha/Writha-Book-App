import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/contexts/ThemeContext';
import { auth, db } from '@/lib/firebase';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

export default function TabLayout() {
  const { colors } = useTheme();
  const [userId, setUserId] = useState(auth.currentUser?.uid || '');
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => onAuthStateChanged(auth, (user) => setUserId(user?.uid || '')), []);
  useEffect(() => {
    if (!userId) {
      setUnreadNotifications(0);
      return;
    }
    const unreadQuery = query(
      collection(db, 'users', userId, 'notifications'),
      where('read', '==', false)
    );
    return onSnapshot(unreadQuery, (snapshot) => setUnreadNotifications(snapshot.size), (error) => {
      console.error('Could not load unread notifications:', error);
      setUnreadNotifications(0);
    });
  }, [userId]);

  return (
    <Tabs 
      screenOptions={{ 
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.tabIconDefault,
        headerShown: false,
        tabBarShowLabel: false,
        tabBarStyle: { 
          backgroundColor: colors.surface,
          borderTopWidth: 0,
          elevation: 0,
          height: 65,
          paddingBottom: 5,
          paddingHorizontal: 10,
        } 
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="home-sharp" size={22} color={color as string} />,
        }}
      />
      
      <Tabs.Screen
        name="library"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="book-sharp" size={22} color={color as string} />,
        }}
      />
      
      <Tabs.Screen
        name="friends"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="people-sharp" size={24} color={color as string} />,
          ...(unreadNotifications > 0 ? {
            tabBarBadge: unreadNotifications > 9 ? '9+' : unreadNotifications,
            tabBarBadgeStyle: { backgroundColor: colors.primary, color: '#FFFFFF', fontSize: 9 },
          } : { tabBarBadge: undefined }),
        }}
      />
      
      <Tabs.Screen
        name="feed"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="grid-sharp" size={22} color={color as string} />,
        }}
      />

      <Tabs.Screen
        name="discover"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="compass-outline" size={22} color={color as string} />,
        }}
      />
      
      <Tabs.Screen
        name="wallet"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="wallet-sharp" size={22} color={color as string} />,
        }}
      />

      <Tabs.Screen
        name="profile"
        options={{
          tabBarIcon: ({ color }) => <Ionicons name="person-sharp" size={22} color={color as string} />,
        }}
      />
    </Tabs>
  );
}
