# Requisitos del MVP

## Propósito

Registrar la asistencia de aprendices del SENA en la clase correcta y permitir al instructor revisar su lista. La aplicación relaciona al aprendiz con su ficha institucional y registra cada asistencia contra el identificador de una clase.

## Roles

| Rol | Acciones |
| --- | --- |
| Aprendiz | Crea su cuenta con la ficha oficial, inicia sesión, consulta sus clases y registra asistencia mediante un QR vigente. |
| Instructor | Activa su cuenta por invitación de Administración, crea clases, publica sus códigos y consulta las listas de sus clases. |
| Administración | Gestiona usuarios e invitaciones y supervisa las clases y asistencias desde el portal privado. |

## Reglas funcionales

1. El servidor valida la contraseña y determina el rol. La ficha se maneja como texto y conserva los ceros iniciales.
2. Dos instructores pueden crear clases para una misma ficha. Cada clase tiene su identificador y su propia lista de asistencia.
3. El enlace QR conserva la clase durante el inicio de sesión. El servidor rechaza códigos vencidos, revocados, de clases cerradas o de otra ficha.
4. Volver a escanear un código vigente conserva un solo registro por aprendiz, clase y fecha.
5. La recuperación automática requiere un canal de correo configurado. Los instructores se incorporan por invitación y el registro público corresponde al rol aprendiz.

## Criterios de aceptación

Para aceptar el MVP en servidor, comprobar el acceso con los dos roles, el QR desde un celular, la separación de clases con una ficha compartida y la conservación de cuentas y asistencias después de reiniciar. Confirmar contraste, navegación por teclado y mensajes de error en el formulario. El navegador necesita poder abrir el dominio HTTPS publicado.
