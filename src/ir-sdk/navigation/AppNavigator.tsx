import {NavigationContainer, DefaultTheme} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {OrientationScreen} from '../screens/OrientationScreen';
import {CameraScreen} from '../screens/CameraScreen';
import {CropScreen} from '../screens/CropScreen';
import {BlurScreen} from '../screens/BlurScreen';
import {ReviewScreen} from '../screens/ReviewScreen';
export type RootStackParams = {Orientation: undefined; Camera: undefined; Crop: undefined; Blur: undefined; Review: undefined};
const Stack = createNativeStackNavigator<RootStackParams>();
export function AppNavigator() {return <NavigationContainer theme={{...DefaultTheme, colors: {...DefaultTheme.colors, background: '#000'}}}><Stack.Navigator initialRouteName="Orientation" screenOptions={{headerShown: false, animation: 'fade'}}><Stack.Screen name="Orientation" component={OrientationScreen}/><Stack.Screen name="Camera" component={CameraScreen}/><Stack.Screen name="Crop" component={CropScreen}/><Stack.Screen name="Blur" component={BlurScreen}/><Stack.Screen name="Review" component={ReviewScreen}/></Stack.Navigator></NavigationContainer>;}
