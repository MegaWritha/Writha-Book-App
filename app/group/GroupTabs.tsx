import React from "react";
import { View, StyleSheet } from "react-native";
import GroupChat from "./GroupChat";
import CollectivePublishPanel from "./CollectivePublishPanel";

export type GroupTab = "discussion" | "publish";

export default function GroupTabs({
  groupId,
  groupData,
  activeTab,
}: {
  groupId: string;
  groupData: any;
  activeTab: GroupTab;
}) {
  return (
    <View style={styles.container}>
      {activeTab === "discussion" ? (
        <GroupChat groupId={groupId} memberIds={groupData?.members || []} />
      ) : (
        <CollectivePublishPanel groupId={groupId} groupData={groupData} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1, minHeight: 0 } });
