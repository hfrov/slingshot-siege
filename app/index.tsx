import { StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import GameView from '../src/components/GameView';

export default function HomeScreen() {
  return (
    <SafeAreaView style={styles.container}>
      <GameView />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1a1a2e',
  },
});
