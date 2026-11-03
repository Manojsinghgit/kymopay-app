/**
 * @format
 */

import { AppRegistry } from 'react-native';
import { setBackgroundMessageHandler } from '@react-native-firebase/messaging';
import App from './App';
import { messaging } from './bridge';
import { name as appName } from './app.json';

// The phone shows notifications by itself while the app is closed; nothing else to do here.
const m = messaging();
if (m) setBackgroundMessageHandler(m, async () => {});

AppRegistry.registerComponent(appName, () => App);
