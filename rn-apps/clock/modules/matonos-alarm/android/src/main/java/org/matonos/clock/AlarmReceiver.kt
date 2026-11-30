package org.matonos.clock

import android.app.*
import android.content.*
import android.os.Build
import android.util.Log

class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      val id = intent.getStringExtra("id") ?: error("missing alarm id")
      val label = intent.getStringExtra("label") ?: "Alarm"
      val activity = PendingIntent.getActivity(context, id.hashCode(), Intent(context, AlarmActivity::class.java).putExtra("id", id).putExtra("label", label), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val manager = context.getSystemService(NotificationManager::class.java)
      manager.createNotificationChannel(NotificationChannel("alarms", "Alarms", NotificationManager.IMPORTANCE_HIGH).apply { setBypassDnd(true); lockscreenVisibility = Notification.VISIBILITY_PUBLIC })
      val notification = Notification.Builder(context, "alarms").setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(label).setContentText("Alarm is ringing").setCategory(Notification.CATEGORY_ALARM).setPriority(Notification.PRIORITY_MAX).setFullScreenIntent(activity, true).setOngoing(true).build()
      manager.notify(id.hashCode(), notification)
      activity.send()
      Log.i("MatonAlarm", "alarm fired id=$id")
      if (!id.startsWith("timer:")) MatonAlarmModule.schedule(context)
    } catch (e: Exception) { Log.e("MatonAlarm", "failed delivering alarm", e) }
  }
}

class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try { MatonAlarmModule.schedule(context); Log.i("MatonAlarm", "rescheduled after ${intent.action}") }
    catch (e: Exception) { Log.e("MatonAlarm", "failed rescheduling after ${intent.action}", e) }
  }
}
